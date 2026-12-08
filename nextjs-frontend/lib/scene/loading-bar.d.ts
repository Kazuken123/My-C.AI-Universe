export class TopLoadingBar {
  start(): void;
  done(): void;
  destroy(): void;
}

export const loadingBar: TopLoadingBar;
export function mountLoadingBar(): { destroy: () => void };
export default loadingBar;
