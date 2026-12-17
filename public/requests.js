// A browser can deliver a location or network result even after the user changed their mind.
export class LatestRequest {
  #current;

  start() {
    this.#current = Symbol();
    return this.#current;
  }

  cancel() {
    this.#current = undefined;
  }

  finish(token) {
    if (!token || token !== this.#current) return false;
    this.cancel();
    return true;
  }
}
