import type { Dataset } from "../shared/dataset";
import type { Stage } from "../shared/protocol";
import { songsLeft } from "../shared/rules";
import type { Settings } from "../shared/rules";

/** 曲は歌手ごとに ID が付くので、歌手と曲の組で指す。 */
export type SongRef = { artistId: string; songId: string };
export type SetlistSong = SongRef & { key: string; title: string; artist: string; played: boolean };

const songKey = ({ artistId, songId }: SongRef): string => `${artistId}/${songId}`;

/** 司会者の曲の一覧（S5）。歌手をまたいで、データセットの並びで。 */
export function setlistOf(datasets: readonly Dataset[], played: readonly SongRef[]): SetlistSong[] {
  const done = new Set(played.map((song) => songKey(song)));
  return datasets.flatMap(({ artist, songs }) =>
    songs.map((song) => {
      const ref = { artistId: artist.id, songId: song.id };
      return {
        ...ref,
        key: songKey(ref),
        title: song.title,
        artist: artist.name,
        played: done.has(songKey(ref)),
      };
    }),
  );
}

export const canPickSongAt = (stage: Stage | undefined, played: number, settings: Settings | undefined): boolean =>
  (stage === "waiting" || stage === "revealed") && settings !== undefined && songsLeft(played, settings);
