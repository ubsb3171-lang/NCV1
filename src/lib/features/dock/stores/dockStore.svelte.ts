export class DockStore {
  isDockFrameVisible = $state(false);
  dockedWindows = $state<string[]>([]); // 'CHAT', 'SETTINGS'

  toggleDockFrame() {
    this.isDockFrameVisible = !this.isDockFrameVisible;
  }

  dockWindow(id: string) {
    if (!this.dockedWindows.includes(id)) {
      this.dockedWindows.push(id);
    }
  }

  undockWindow(id: string) {
    this.dockedWindows = this.dockedWindows.filter((w) => w !== id);
  }

  bringToFront(id: string) {
    if (this.dockedWindows.includes(id)) {
      this.dockedWindows = this.dockedWindows.filter((w) => w !== id);
      this.dockedWindows.push(id);
    }
  }
}
export const dockState = new DockStore();
