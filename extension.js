// The module 'vscode' contains the VS Code extensibility API
const vscode = require('vscode');
const { FileManagerProvider } = require('./FileManagerProvider');

/**
 * This method is called when your extension is activated.
 * Your extension is activated the very first time the command is executed.
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {

    console.log('Congratulations, your extension "file-manager-xt" is now active!');

    // Create the TreeDataProvider
    const fileManagerProvider = new FileManagerProvider(context);

    // Register the TreeView with Drag & Drop support
    const treeView = vscode.window.createTreeView('fileManagerXt', {
        treeDataProvider: fileManagerProvider,
        showCollapseAll: true,
        canSelectMany: false,
        dragAndDropController: fileManagerProvider // Enable Drag & Drop
    });
    
    context.subscriptions.push(treeView);

    // Register Commands
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.refresh', () => {
        fileManagerProvider.refresh();
    }));

    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.openFile', (resourceUri) => {
        vscode.window.showTextDocument(resourceUri);
    }));

    // --- Recent Files Commands ---
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.clearRecent', () => {
        fileManagerProvider.recentFiles.clear();
    }));

    // --- Custom Set Commands ---
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.addSet', async () => {
        const setName = await vscode.window.showInputBox({ prompt: 'Enter the name for the new set' });
        if (setName) {
            fileManagerProvider.customSets.createSet(setName);
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.renameSet', async (item) => {
        const newName = await vscode.window.showInputBox({ value: item.label, prompt: 'Enter the new name for the set' });
        if (newName) {
            fileManagerProvider.customSets.renameSet(item.label, newName);
        }
    }));
    
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.deleteSet', async (item) => {
        const confirm = await vscode.window.showWarningMessage(`Are you sure you want to delete the set "${item.label}"?`, { modal: true }, 'Yes');
        if (confirm === 'Yes') {
            fileManagerProvider.customSets.deleteSet(item.label);
        }
    }));
    
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.addFileToSet', async () => {
         const activeEditor = vscode.window.activeTextEditor;
        if (!activeEditor) {
            vscode.window.showInformationMessage('No active file to add.');
            return;
        }
        const filePath = activeEditor.document.uri;
        const setNames = fileManagerProvider.customSets.getSetNames();
        if(setNames.length === 0) {
             vscode.window.showInformationMessage('No custom sets created yet. Please create a set first.');
             return;
        }
        
        const setName = await vscode.window.showQuickPick(setNames, { placeHolder: 'Select a set to add the file to' });
        
        if (setName) {
            fileManagerProvider.customSets.addFileToSet(setName, filePath);
        }
    }));
    
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.addActiveFileToThisSet', (item) => {
        const activeEditor = vscode.window.activeTextEditor;
        if (!activeEditor || activeEditor.document.isUntitled) {
            vscode.window.showInformationMessage('No active file to add, or the file is not saved yet.');
            return;
        }
        const fileUri = activeEditor.document.uri;
        if (item && item.label) {
            fileManagerProvider.customSets.addFileToSet(item.label, fileUri);
        }
    }));

     context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.removeFromFileSet', (item) => {
        fileManagerProvider.customSets.removeFileFromSet(item.set.label, item.resourceUri);
    }));

    // --- Folder Section Commands ---
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.addFolder', async () => {
        const folderUris = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            openLabel: 'Add Folder'
        });

        if (folderUris && folderUris.length > 0) {
            fileManagerProvider.folders.addFolder(folderUris[0]);
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.removeFolder', (item) => {
        fileManagerProvider.folders.removeFolder(item.resourceUri);
    }));
    
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.renameFolder', async (item) => {
        const newName = await vscode.window.showInputBox({ value: item.label, prompt: 'Enter a new alias for this folder' });
        if (newName) {
            fileManagerProvider.folders.renameFolder(item.resourceUri, newName);
        }
    }));

    // --- Sorting Command ---
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.toggleSort', (item) => {
        let itemId;
        if (item.contextValue === 'folder') {
            itemId = item.resourceUri.toString();
        } else { // customSet, group
            itemId = item.label;
        }
        fileManagerProvider.toggleSortState(itemId);
    }));


    // --- Section Reordering Commands ---
    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.moveSectionUp', (item) => {
        fileManagerProvider.moveSection(item.sectionId, 'up');
    }));

    context.subscriptions.push(vscode.commands.registerCommand('fileManagerXt.moveSectionDown', (item) => {
        fileManagerProvider.moveSection(item.sectionId, 'down');
    }));
    
    // --- State Saving ---
    treeView.onDidCollapseElement(e => {
        fileManagerProvider.setCollapsibleState(e.element.id, e.element.collapsibleState);
    });

    treeView.onDidExpandElement(e => {
        fileManagerProvider.setCollapsibleState(e.element.id, e.element.collapsibleState);
    });
}

// This method is called when your extension is deactivated
function deactivate() {}

module.exports = {
    activate,
    deactivate
}