const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

class FileManagerProvider {
    constructor(context) {
        this.context = context;
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;

        // Load state from storage
        this.state = this.context.workspaceState;
        this.sectionOrder = this.state.get('sectionOrder', ['recent', 'custom', 'groups', 'folders']);
        this.collapsibleStates = this.state.get('collapsibleStates', {});
        this.sortStates = this.state.get('sortStates', {}); // To store sort order for items

        // Initialize Section Handlers
        this.recentFiles = new RecentFilesHandler(this, this.state);
        this.customSets = new CustomSetsHandler(this, this.state);
        this.groupedFiles = new GroupedFilesHandler(this);
        this.folders = new FoldersHandler(this, this.state);

        // Event Listeners
        vscode.window.onDidChangeActiveTextEditor(() => this.recentFiles.add(vscode.window.activeTextEditor?.document.uri));
    }

    // --- Drag & Drop Implementation (v0.2.0 Feature) ---
    dropMimeTypes = ['application/vnd.code.tree.fileManagerXt', 'text/uri-list'];
    dragMimeTypes = ['application/vnd.code.tree.fileManagerXt'];

    // Added underscore to _token to silence linter
    async handleDrag(source, dataTransfer, _token) {
        // Support internal dragging (reordering) - Set the mime type for our tree
        dataTransfer.set('application/vnd.code.tree.fileManagerXt', new vscode.DataTransferItem(source));
    }

    // Added underscore to _token to silence linter
    async handleDrop(target, dataTransfer, _token) {
        if (!target) return;

        // 1. Handle External Files (Dragged from VS Code Explorer)
        const uriListItem = dataTransfer.get('text/uri-list');
        if (uriListItem) {
            // Only allow dropping files into a "Custom Set"
            if (target.contextValue !== 'customSet') {
                vscode.window.showWarningMessage("You can only drag files into a Custom Set.");
                return;
            }

            try {
                const uriString = await uriListItem.asString();
                const uris = uriString.split(/\r?\n/).filter(u => u);
                
                let addedCount = 0;
                for (const uriStr of uris) {
                    try {
                        const uri = vscode.Uri.parse(uriStr);
                        // Only add actual files, not folders (unless logic updated to support folders)
                        if (uri.scheme === 'file') {
                            this.customSets.addFileToSet(target.label, uri);
                            addedCount++;
                        }
                    } catch (e) {
                        // Use 'e' in the console log so it is not unused
                        console.error("Invalid URI dropped:", uriStr, e);
                    }
                }
                
                if (addedCount > 0) {
                    // Expand the target set to show the new files
                    this.setCollapsibleState(target.id, vscode.TreeItemCollapsibleState.Expanded);
                }
            } catch (err) {
                console.error("Error handling drop:", err);
            }
            return;
        }

        // 2. Handle Internal Reordering (Future Feature: Reordering items inside a set)
        // const internalItem = dataTransfer.get('application/vnd.code.tree.fileManagerXt');
        // if (internalItem) { ... logic for reordering ... }
    }
    // ---------------------------------------------------

    refresh() {
        this._onDidChangeTreeData.fire();
    }
    
    getTreeItem(element) {
        return element;
    }

    getChildren(element) {
        if (element) {
            // Children of a main section
            switch(element.id) {
                case 'recent-section':
                    return this.recentFiles.getChildren();
                case 'custom-section':
                    return this.customSets.getChildren();
                case 'groups-section':
                    return this.groupedFiles.getChildren();
                case 'folders-section':
                    return this.folders.getChildren();
                default: // Children of a sub-item (e.g., a custom set or a folder)
                    if(element.getMoreChildren) {
                        return element.getMoreChildren();
                    }
                    return [];
            }
        } else {
            // Top-level sections
            const sections = {
                recent: new SectionItem('Recent', 'recent-section', this.collapsibleStates['recent-section'], this.recentFiles.getCount()),
                custom: new SectionItem('Custom', 'custom-section', this.collapsibleStates['custom-section'], this.customSets.getCount()),
                groups: new SectionItem('Groups', 'groups-section', this.collapsibleStates['groups-section'], this.groupedFiles.getCount()),
                folders: new SectionItem('Folders', 'folders-section', this.collapsibleStates['folders-section'], this.folders.getCount())
            };
            return this.sectionOrder.map(id => sections[id]);
        }
    }

    // --- State Management ---
    setCollapsibleState(id, state) {
        this.collapsibleStates[id] = state;
        this.state.update('collapsibleStates', this.collapsibleStates);
    }

    getSortState(itemId) {
        return this.sortStates[itemId] || 'name'; // Default to 'name'
    }

    toggleSortState(itemId) {
        const currentState = this.getSortState(itemId);
        this.sortStates[itemId] = currentState === 'name' ? 'time' : 'name';
        this.state.update('sortStates', this.sortStates);
        this.refresh();
    }
    
    moveSection(sectionId, direction) {
        const id = sectionId.replace('-section', '');
        const index = this.sectionOrder.indexOf(id);
        if (index === -1) return;

        if (direction === 'up' && index > 0) {
            [this.sectionOrder[index], this.sectionOrder[index - 1]] = [this.sectionOrder[index - 1], this.sectionOrder[index]];
        } else if (direction === 'down' && index < this.sectionOrder.length - 1) {
            [this.sectionOrder[index], this.sectionOrder[index + 1]] = [this.sectionOrder[index + 1], this.sectionOrder[index]];
        }
        
        this.state.update('sectionOrder', this.sectionOrder);
        this.refresh();
    }
}

class SectionItem extends vscode.TreeItem {
    constructor(label, id, state, count) {
        super(label, state ?? vscode.TreeItemCollapsibleState.Expanded);
        this.id = id;
        this.sectionId = id;
        this.description = `(${count})`;
        this.contextValue = id; // e.g., 'recent-section'
    }
}

// --- Handler Classes for each section ---

class RecentFilesHandler {
    constructor(provider, state) {
        this.provider = provider;
        this.state = state;
        this.recentFileUris = this.state.get('recentFiles', []);
    }

    add(uri) {
        if (!uri || uri.scheme !== 'file') return;

        const pathStr = uri.toString();
        const index = this.recentFileUris.indexOf(pathStr);
        if (index > -1) {
            this.recentFileUris.splice(index, 1);
        }
        this.recentFileUris.unshift(pathStr);
        if (this.recentFileUris.length > 30) { // Limit recent files
            this.recentFileUris.pop();
        }
        this.state.update('recentFiles', this.recentFileUris);
        this.provider.refresh();
    }

    clear() {
        this.recentFileUris = [];
        this.state.update('recentFiles', []);
        this.provider.refresh();
    }
    
    getCount() {
        return this.recentFileUris.length;
    }

    getChildren() {
        // Filter out non-existent files and update state
        const existingFiles = this.recentFileUris.filter(uriStr => fs.existsSync(vscode.Uri.parse(uriStr).fsPath));
        if (existingFiles.length < this.recentFileUris.length) {
            this.recentFileUris = existingFiles;
            this.state.update('recentFiles', this.recentFileUris);
        }

        return this.recentFileUris.map(uriStr => new FileItem(vscode.Uri.parse(uriStr)));
    }
}

class CustomSetsHandler {
    constructor(provider, state) {
        this.provider = provider;
        this.state = state;
        // Data structure: { "setName": [{ uri: "uriStr", timestamp: 12345 }, ...] }
        this.sets = this.state.get('customSets', {}); 
    }
    
    createSet(name) {
        if (!this.sets[name]) {
            this.sets[name] = [];
            this.state.update('customSets', this.sets);
            this.provider.refresh();
        }
    }
    
    renameSet(oldName, newName) {
        if (this.sets[oldName] && !this.sets[newName]) {
            this.sets[newName] = this.sets[oldName];
            delete this.sets[oldName];
            // Also move sort state
            const sortState = this.provider.sortStates[oldName];
            if (sortState) {
                this.provider.sortStates[newName] = sortState;
                delete this.provider.sortStates[oldName];
                this.provider.state.update('sortStates', this.provider.sortStates);
            }
            this.state.update('customSets', this.sets);
            this.provider.refresh();
        }
    }
    
    deleteSet(name) {
        if (this.sets[name]) {
            delete this.sets[name];
            this.state.update('customSets', this.sets);
            this.provider.refresh();
        }
    }

    addFileToSet(setName, fileUri) {
        const pathStr = fileUri.toString();
        if (this.sets[setName]) {
            // Check for existence (handle legacy strings and new objects)
            const exists = this.sets[setName].some(item => {
                const itemUri = (typeof item === 'string') ? item : item.uri;
                return itemUri === pathStr;
            });

            if (!exists) {
                // Add with current timestamp
                this.sets[setName].push({ uri: pathStr, timestamp: Date.now() });
                this.state.update('customSets', this.sets);
                this.provider.refresh();
            }
        }
    }
    
    removeFileFromSet(setName, fileUri) {
         const pathStr = fileUri.toString();
         if(this.sets[setName]) {
             const index = this.sets[setName].findIndex(item => {
                const itemUri = (typeof item === 'string') ? item : item.uri;
                return itemUri === pathStr;
             });

             if(index > -1) {
                 this.sets[setName].splice(index, 1);
                 this.state.update('customSets', this.sets);
                 this.provider.refresh();
             }
         }
    }

    getSetNames() {
        return Object.keys(this.sets);
    }
    
    getCount() {
        return Object.keys(this.sets).length;
    }

    getChildren() {
        // Clean up broken links in all sets and migrate legacy string data to objects
        let setsModified = false;
        
        for (const setName in this.sets) {
            const originalSet = this.sets[setName];
            const newSet = [];
            let setChanged = false;

            originalSet.forEach(entry => {
                let uriStr, timestamp;

                if (typeof entry === 'string') {
                    // Migration: Convert string to object
                    uriStr = entry;
                    timestamp = 0; // Legacy items have 0 timestamp
                    setChanged = true;
                } else {
                    uriStr = entry.uri;
                    timestamp = entry.timestamp || 0;
                }

                if (fs.existsSync(vscode.Uri.parse(uriStr).fsPath)) {
                    newSet.push({ uri: uriStr, timestamp });
                } else {
                    setChanged = true; // File removed
                }
            });

            if (setChanged) {
                this.sets[setName] = newSet;
                setsModified = true;
            }
        }

        if (setsModified) {
            this.state.update('customSets', this.sets);
        }

        return Object.keys(this.sets).map(setName => new CustomSetItem(setName, this.sets[setName], this.provider));
    }
}

class GroupedFilesHandler {
    constructor(provider) {
        this.provider = provider;
        vscode.window.tabGroups.onDidChangeTabs(() => this.provider.refresh());
    }

    _getGroups() {
        const groups = {};
        const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs);
        tabs.forEach(tab => {
            if (tab.input instanceof vscode.TabInputText) {
                const uri = tab.input.uri;
                if (uri && uri.scheme === 'file') {
                    const ext = path.extname(uri.fsPath).substring(1) || 'no-extension';
                    if (!groups[ext]) {
                        groups[ext] = [];
                    }
                    groups[ext].push(uri);
                }
            }
        });
        return groups;
    }
    
    getCount() {
        return Object.keys(this._getGroups()).length;
    }
    
    getChildren() {
        const groups = this._getGroups();
        return Object.keys(groups).sort().map(ext => new GroupItem(ext, groups[ext], this.provider));
    }
}

class FoldersHandler {
    constructor(provider, state) {
        this.provider = provider;
        this.state = state;
        this.folders = this.state.get('folders', {}); // { "uriStr": "aliasName" }
        this.watchers = {};
        this._setupWatchers();
    }
    
    _setupWatchers() {
        Object.keys(this.folders).forEach(uriStr => this._createWatcher(vscode.Uri.parse(uriStr)));
    }
    
    _createWatcher(uri) {
        if(this.watchers[uri.toString()]) return;

        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(uri, '**/*'));
        const refreshCallback = () => this.provider.refresh();
        watcher.onDidChange(refreshCallback);
        watcher.onDidCreate(refreshCallback);
        watcher.onDidDelete(refreshCallback);
        this.watchers[uri.toString()] = watcher;
    }

    addFolder(uri) {
        const uriStr = uri.toString();
        if (!this.folders[uriStr]) {
            this.folders[uriStr] = path.basename(uri.fsPath);
            this.state.update('folders', this.folders);
            this._createWatcher(uri);
            this.provider.refresh();
        }
    }
    
    removeFolder(uri) {
        const uriStr = uri.toString();
        if(this.folders[uriStr]) {
            delete this.folders[uriStr];
            this.state.update('folders', this.folders);
            this.watchers[uriStr]?.dispose();
            delete this.watchers[uriStr];
            this.provider.refresh();
        }
    }

    renameFolder(uri, newName) {
        const uriStr = uri.toString();
        if(this.folders[uriStr]) {
            this.folders[uriStr] = newName;
            this.state.update('folders', this.folders);
            this.provider.refresh();
        }
    }
    
    getCount() {
        return Object.keys(this.folders).length;
    }
    
    getChildren() {
        return Object.keys(this.folders).map(uriStr => {
             const uri = vscode.Uri.parse(uriStr);
             const alias = this.folders[uriStr];
             return new FolderItem(alias, uri, this.provider);
        });
    }
}


// --- Tree Item Classes ---

function sortItems(items, sortBy) {
    if (sortBy === 'time') {
        return items.sort((a, b) => {
            try {
                const statA = fs.statSync(a.resourceUri.fsPath);
                const statB = fs.statSync(b.resourceUri.fsPath);
                return statB.mtimeMs - statA.mtimeMs;
            } catch (_e) { // Renamed e to _e to silence linter
                return 0; // Don't sort if file stats can't be read
            }
        });
    }
    // Default sort by name (label)
    return items.sort((a, b) => {
        const labelA = typeof a.label === 'string' ? a.label : a.label.label;
        const labelB = typeof b.label === 'string' ? b.label : b.label.label;
        return labelA.localeCompare(labelB);
    });
}

class FileItem extends vscode.TreeItem {
    set; // Reference to parent CustomSetItem

    constructor(uri) {
        super(path.basename(uri.fsPath), vscode.TreeItemCollapsibleState.None);
        this.resourceUri = uri;
        this.description = path.dirname(vscode.workspace.asRelativePath(uri));
        this.command = {
            command: 'fileManagerXt.openFile',
            title: 'Open File',
            arguments: [uri],
        };
        this.tooltip = uri.fsPath;
    }
}

class CustomSetItem extends vscode.TreeItem {
    constructor(label, fileData, provider) {
        super(label, vscode.TreeItemCollapsibleState.Collapsed);
        this.fileData = fileData; // Array of { uri, timestamp }
        this.provider = provider;
        this.contextValue = 'customSet';
        this.description = `(${fileData.length})`;
    }
    
    getMoreChildren() {
        const sortOrder = this.provider.getSortState(this.label);
        let items = [...this.fileData];

        items.sort((a, b) => {
            if (sortOrder === 'time') {
                const timeDiff = a.timestamp - b.timestamp;
                if (timeDiff !== 0) return timeDiff;
            }
            
            const nameA = path.basename(vscode.Uri.parse(a.uri).fsPath);
            const nameB = path.basename(vscode.Uri.parse(b.uri).fsPath);
            return nameA.localeCompare(nameB);
        });

        return items.map(entry => {
            const item = new FileItem(vscode.Uri.parse(entry.uri));
            item.contextValue = 'fileInSet';
            item.set = this;
            return item;
        });
    }
}

class GroupItem extends vscode.TreeItem {
     constructor(label, fileUris, provider) {
        super(label, vscode.TreeItemCollapsibleState.Collapsed);
        this.fileUris = fileUris;
        this.provider = provider;
        this.contextValue = 'group';
        this.description = `(${fileUris.length})`;
    }
    
    getMoreChildren() {
        const items = this.fileUris.map(uri => new FileItem(uri));
        const sortOrder = this.provider.getSortState(this.label);
        return sortItems(items, sortOrder);
    }
}

class FolderItem extends vscode.TreeItem {
    constructor(label, uri, provider) {
        super(label, vscode.TreeItemCollapsibleState.Collapsed);
        this.resourceUri = uri;
        this.provider = provider;
        this.contextValue = 'folder';
        this.tooltip = uri.fsPath;
    }
    
    getMoreChildren() {
        const folderPath = this.resourceUri.fsPath;
        if (!fs.existsSync(folderPath)) {
            return [];
        }

        const entries = fs.readdirSync(folderPath, { withFileTypes: true });
        const items = entries.map(entry => {
            const res = vscode.Uri.joinPath(this.resourceUri, entry.name);
            if(entry.isDirectory()) {
                return new FolderItem(entry.name, res, this.provider);
            }
            return new FileItem(res);
        });

        const sortOrder = this.provider.getSortState(this.resourceUri.toString());
        return sortItems(items, sortOrder);
    }
}


module.exports = {
    FileManagerProvider
};