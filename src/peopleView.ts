import * as vscode from 'vscode';
import { LinkState, Member } from './chatLink';

/**
 * "People" list under the chat. It also carries the new-message count:
 * VS Code shows a list's count on the activity bar icon even before the chat
 * panel has been opened (a chat panel can only show it after it is opened).
 */
export class PeopleView implements vscode.TreeDataProvider<Member> {
  static readonly viewId = 'lanChess.people';
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly tree: vscode.TreeView<Member>;
  private state: LinkState = { kind: 'idle' };

  constructor() {
    this.tree = vscode.window.createTreeView(PeopleView.viewId, { treeDataProvider: this });
  }

  setState(s: LinkState) {
    this.state = s;
    this.tree.description = s.kind === 'room' ? (s.online ? `${s.members.length}` : 'reconnecting…') : undefined;
    this.changed.fire();
  }

  setUnread(n: number) {
    this.tree.badge = n > 0 ? { value: n, tooltip: `${n} new message${n === 1 ? '' : 's'}` } : undefined;
  }

  getChildren(): Member[] {
    return this.state.kind === 'room' ? this.state.members : [];
  }

  getTreeItem(m: Member): vscode.TreeItem {
    const s = this.state;
    const me = s.kind === 'room' && m.id === s.myId;
    const item = new vscode.TreeItem(m.name);
    item.description = [m.host ? 'host' : '', me ? 'you' : ''].filter(Boolean).join(' · ');
    item.iconPath = new vscode.ThemeIcon(m.host ? 'star-full' : 'person');
    item.command = { command: 'lanChess.open', title: 'Open chat' };
    return item;
  }

  dispose() {
    this.tree.dispose();
    this.changed.dispose();
  }
}
