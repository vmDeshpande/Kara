export const REST_UNREACHABLE_MESSAGE = "Kara could not reach the backend. Check that it is running.";

export interface BackendInitializationOptions<T> {
  readonly run: () => Promise<T>;
  readonly onStart?: () => void;
  readonly onSuccess: (result: T) => void;
  readonly onFailure: (error: unknown) => void;
}

export class BackendInitializationCoordinator<T> {
  readonly #options: BackendInitializationOptions<T>;
  #active = true;
  #generation = 0;
  #inFlight: Promise<T | undefined> | undefined;
  #ready = false;

  constructor(options: BackendInitializationOptions<T>) {
    this.#options = options;
  }

  get ready(): boolean { return this.#ready; }
  get inProgress(): boolean { return this.#inFlight !== undefined; }

  activate(): void {
    this.#active = true;
    this.#generation += 1;
    this.#inFlight = undefined;
  }

  dispose(): void {
    this.#active = false;
    this.#generation += 1;
  }

  initialize(force = false): Promise<T | undefined> {
    if (!this.#active) return Promise.resolve(undefined);
    if (this.#ready && !force) return Promise.resolve(undefined);
    if (this.#inFlight && !force) return this.#inFlight;

    this.#options.onStart?.();
    const generation = ++this.#generation;
    let attempt!: Promise<T | undefined>;
    attempt = (async () => {
      try {
        const result = await this.#options.run();
        if (!this.#active || generation !== this.#generation) return undefined;
        this.#ready = true;
        this.#options.onSuccess(result);
        return result;
      } catch (error) {
        if (this.#active && generation === this.#generation) {
          this.#ready = false;
          this.#options.onFailure(error);
        }
        return undefined;
      } finally {
        if (this.#inFlight === attempt) this.#inFlight = undefined;
      }
    })();
    this.#inFlight = attempt;
    return attempt;
  }
}

export function composerReady(
  restReady: boolean,
  connection: "connecting" | "connected" | "disconnected" | "error",
  activeId: string | undefined,
): boolean {
  return restReady && connection === "connected" && typeof activeId === "string";
}
