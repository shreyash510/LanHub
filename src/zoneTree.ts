import * as vscode from 'vscode';
import { GAME_NAME, GameId, ZoneState } from './zone';

const GAMES: { id: GameId; icon: string }[] = [
  { id: 'chess', icon: '♞' },
  { id: 'ttt', icon: '#' },
  { id: 'ludo', icon: '⚄' },
  { id: 'snake', icon: '🐍' },
  { id: 'tanks', icon: '💥' },
];

type Node =
  | { kind: 'mine'; label: string; what: string }
  | { kind: 'section'; id: 'games' | 'rooms'; label: string }
  | { kind: 'game'; id: GameId; open: number }
  | { kind: 'room'; id: string; name: string; game: GameId; sub: string; canJoin: boolean }
  | { kind: 'empty'; label: string };

/**
 * "Zone" list under Chat and People: your game, the games, and the rooms on
 * the network. Clicking opens the Zone in the chat panel.
 */
export class ZoneTree implements vscode.TreeDataProvider<Node> {
  static readonly viewId = 'lanChess.zone';
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly tree: vscode.TreeView<Node>;
  private z?: ZoneState;
  private meId = '';
  private locked = false;
  /** What is shown now, to redraw only when it changes (Snake updates many times a second). */
  private shown = '';

  constructor() {
    this.tree = vscode.window.createTreeView(ZoneTree.viewId, { treeDataProvider: this });
  }

  set(z: ZoneState | undefined, meId: string, locked: boolean) {
    this.z = z;
    this.meId = meId;
    this.locked = locked;
    const key = JSON.stringify([locked, this.mine()?.what, this.mine()?.label, z?.rooms.map((r) => [r.id, r.state, r.players.length, r.open, r.game])]);
    if (key !== this.shown) {
      this.shown = key;
      this.changed.fire();
    }
  }

  /** My room in short: name and what is going on. */
  private mine(): { label: string; what: string } | undefined {
    const r = this.z?.room;
    if (!r) return undefined;
    const me = this.meId;
    let what = 'Watching';
    if (r.state === 'waiting') what = 'Waiting for players';
    else if (r.state === 'over') what = 'Game over';
    else if (r.ludo) what = r.ludo.seats[r.ludo.turn]?.id === me ? 'Your turn' : 'Playing';
    else if (r.snake) what = 'Playing';
    else if (r[r.turn]?.id === me) what = 'Your turn';
    else if (r.w?.id === me || r.b?.id === me) what = 'Their turn';
    return { label: `${GAME_NAME[r.game]} · ${r.name}`, what };
  }

  getChildren(n?: Node): Node[] {
    if (this.locked || !this.z) return [];
    const rooms = this.z.rooms;
    if (!n) {
      const out: Node[] = [];
      const m = this.mine();
      if (m) out.push({ kind: 'mine', label: m.label, what: m.what });
      out.push({ kind: 'section', id: 'games', label: 'Games' }, { kind: 'section', id: 'rooms', label: `Rooms (${rooms.filter((r) => r.id !== this.z!.room?.id).length})` });
      return out;
    }
    if (n.kind === 'section' && n.id === 'games') {
      return GAMES.map((g) => ({ kind: 'game', id: g.id, open: rooms.filter((r) => r.game === g.id && r.open).length }));
    }
    if (n.kind === 'section' && n.id === 'rooms') {
      const mine = this.z.room?.id;
      const list: Node[] = rooms
        .filter((r) => r.id !== mine)
        .map((r) => ({
          kind: 'room',
          id: r.id,
          name: r.name,
          game: r.game,
          canJoin: r.open,
          sub:
            r.state === 'playing'
              ? 'playing'
              : r.open
                ? r.size
                  ? `waiting ${r.players.length} of ${r.size}`
                  : 'waiting for a player'
                : 'finished',
        }));
      return list.length ? list : [{ kind: 'empty', label: 'No rooms yet. Click a game to create one.' }];
    }
    return [];
  }

  getTreeItem(n: Node): vscode.TreeItem {
    switch (n.kind) {
      case 'mine': {
        const it = new vscode.TreeItem(n.label);
        it.description = n.what;
        it.iconPath = new vscode.ThemeIcon(n.what === 'Your turn' ? 'bell-dot' : 'play-circle');
        it.tooltip = 'Your game. Click to open the board.';
        it.command = { command: 'lanChess.zoneOpen', title: 'Open', arguments: [{ board: true }] };
        return it;
      }
      case 'section': {
        const it = new vscode.TreeItem(n.label, vscode.TreeItemCollapsibleState.Expanded);
        it.iconPath = new vscode.ThemeIcon(n.id === 'games' ? 'game' : 'broadcast');
        return it;
      }
      case 'game': {
        const g = GAMES.find((x) => x.id === n.id)!;
        const it = new vscode.TreeItem(`${g.icon}  ${GAME_NAME[n.id]}`);
        it.description = n.open ? `${n.open} open room${n.open > 1 ? 's' : ''}` : '';
        it.tooltip = `Open the Zone on ${GAME_NAME[n.id]}: its rooms, and create one.`;
        it.command = { command: 'lanChess.zoneOpen', title: 'Open', arguments: [{ game: n.id }] };
        return it;
      }
      case 'room': {
        const g = GAMES.find((x) => x.id === n.game)!;
        const it = new vscode.TreeItem(`${g.icon}  ${n.name}`);
        it.description = `${GAME_NAME[n.game]} · ${n.sub}`;
        it.tooltip = n.canJoin ? 'Click to join this room.' : 'Click to watch this room.';
        it.command = { command: 'lanChess.zoneOpen', title: 'Join', arguments: [{ join: n.id, game: n.game }] };
        return it;
      }
      case 'empty':
        return new vscode.TreeItem(n.label);
    }
  }

  dispose() {
    this.tree.dispose();
    this.changed.dispose();
  }
}
