export type AudioTransportProps = {
  readonly name: string | undefined;
  readonly currentTime: number;
  readonly duration: number;
  readonly canSeek: boolean;
  readonly loading: boolean;
  readonly playing: boolean;
  readonly toggle: () => void;
  readonly seek: (seconds: number) => void;
};

export function timestamp(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}
