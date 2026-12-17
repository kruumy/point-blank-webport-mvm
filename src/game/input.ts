// Shared keyboard/mouse state. Edge-triggered sets are cleared by endFrame() once per tick.
export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private mouse = new Set<number>();
  private mousePressed = new Set<number>();
  lookDX = 0;
  lookDY = 0;
  wheel = 0;

  private abort = new AbortController();

  constructor(private lockTarget: HTMLElement = document.body) {
    const signal = this.abort.signal;
    window.addEventListener("keydown", (e) => {
      // game keys the browser also binds: Tab, Space, Ctrl+<key> (crouch) while the game holds the mouse
      if (e.code === "Tab" || e.code === "Space" || (this.locked && e.ctrlKey)) e.preventDefault();
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
    }, { signal });
    window.addEventListener("keyup", (e) => this.down.delete(e.code), { signal });
    window.addEventListener("blur", () => {
      this.down.clear();
      this.mouse.clear();
    }, { signal });
    document.addEventListener("mousemove", (e) => {
      if (!this.locked) return;
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
    }, { signal });
    document.addEventListener("mousedown", (e) => {
      if (!this.locked) return;
      this.mouse.add(e.button);
      this.mousePressed.add(e.button);
    }, { signal });
    document.addEventListener("mouseup", (e) => this.mouse.delete(e.button), { signal });
    document.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
    document.addEventListener(
      "wheel",
      (e) => {
        if (this.locked) this.wheel += Math.sign(e.deltaY);
      },
      { passive: true, signal }
    );
  }

  /** Drops every listener: Space / Tab must work in the menus again. */
  dispose(): void {
    this.abort.abort();
  }

  get locked(): boolean {
    return document.pointerLockElement === this.lockTarget;
  }

  key(code: string): boolean {
    return this.down.has(code);
  }
  keyPressed(code: string): boolean {
    return this.pressed.has(code);
  }
  button(b: number): boolean {
    return this.mouse.has(b);
  }
  buttonPressed(b: number): boolean {
    return this.mousePressed.has(b);
  }

  endFrame(): void {
    this.pressed.clear();
    this.mousePressed.clear();
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheel = 0;
  }
}
