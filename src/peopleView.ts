import * as vscode from 'vscode';
import { Contact } from './node';

type Person = Contact & { online: boolean };

/**
 * "People" list under the chat: who is on the network, online first.
 * It also carries the new-message count: VS Code shows a list's count on the
 * activity bar icon even before the chat panel has been opened.
 */
export class PeopleView implements vscode.TreeDataProvider<Person> {
  static readonly viewId = 'lanChess.people';
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly tree: vscode.TreeView<Person>;
  private people: Person[] = [];

  constructor() {
    this.tree = vscode.window.createTreeView(PeopleView.viewId, { treeDataProvider: this });
  }

  setPeople(people: Person[]) {
    this.people = people;
    const online = people.filter((p) => p.online).length;
    this.tree.description = people.length ? `${online} online` : undefined;
    this.changed.fire();
  }

  setUnread(n: number) {
    this.tree.badge = n > 0 ? { value: n, tooltip: `${n} new message${n === 1 ? '' : 's'}` } : undefined;
  }

  getChildren(): Person[] {
    return this.people;
  }

  getTreeItem(p: Person): vscode.TreeItem {
    const item = new vscode.TreeItem(p.name);
    item.description = p.online ? 'online' : 'offline';
    item.iconPath = new vscode.ThemeIcon(
      p.online ? 'circle-filled' : 'circle-outline',
      p.online ? new vscode.ThemeColor('testing.iconPassed') : undefined
    );
    item.tooltip = p.ip ? `${p.name} · ${p.ip}` : p.name;
    item.command = { command: 'lanChess.openChat', title: 'Chat', arguments: [`d:${p.id}`] };
    // Online people get a 🖥 button: ask to see their screen.
    item.contextValue = p.online ? 'personOnline' : 'person';
    return item;
  }

  dispose() {
    this.tree.dispose();
    this.changed.dispose();
  }
}
