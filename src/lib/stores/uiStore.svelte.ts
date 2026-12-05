export class UIStore {
  isSubMenuVisible = $state(false);
  isBarHidden = $state(false);
  isChatOpen = $state(false);
  isVoiceCallOpen = $state(false);
  isSettingsOpen = $state(false);
  dockPosition = $state({ x: 0, y: 0 });

  // Global z-index counter — each window that gets focused bumps this
  private _topZ = $state(990);
  get topZ() {
    return this._topZ;
  }
  bumpZ(): number {
    this._topZ += 1;
    return this._topZ;
  }

  toggleBar() {
    this.isBarHidden = !this.isBarHidden;

    if (!this.isBarHidden) {
      this.dockPosition = { x: 0, y: 0 };
    }
  }

  toggleChat() {
    this.isChatOpen = !this.isChatOpen;
  }

  toggleVoiceCall() {
    this.isVoiceCallOpen = !this.isVoiceCallOpen;
  }

  toggleSettings() {
    this.isSettingsOpen = !this.isSettingsOpen;
  }

  setSubMenuVisible(visible: boolean) {
    this.isSubMenuVisible = visible;
  }

  setDockPosition(x: number, y: number) {
    if (this.dockPosition.x === x && this.dockPosition.y === y) return;
    this.dockPosition = { x, y };
  }
}

export const uiState = new UIStore();
