import type { Match, MatchPayload } from "./types.js";

export class DuplicateMatchError extends Error {
  constructor(public readonly match: Match) {
    super("This result has already been recorded.");
  }
}

type SubmissionStore = {
  slot: (signature: string) => string;
  newKey: () => string;
  get: (slot: string) => string | null | Promise<string | null>;
  set: (slot: string, key: string) => void | Promise<void>;
  remove: (slot: string) => void | Promise<void>;
};

export class SubmissionStorageError extends Error {}

export function createMatchSubmitter(store: SubmissionStore) {
  return async function submitMatch(
    userId: string,
    payload: MatchPayload,
    createMatch: (payload: MatchPayload, key: string) => Promise<unknown>,
  ) {
    // Keep independent attempts even if another game is entered before a retry.
    const signature = JSON.stringify([
      userId,
      payload.playedAt,
      payload.teamAPlayerIds,
      payload.teamBPlayerIds,
      payload.sets.map(({ teamAPoints, teamBPoints }) => [teamAPoints, teamBPoints]),
      payload.isTiebreak,
      payload.isRanked,
    ]);
    let slot: string;
    let key: string;
    try {
      slot = store.slot(signature);
      const saved = await store.get(slot);
      if (saved && /^[a-zA-Z0-9-]{1,128}$/.test(saved)) {
        key = saved;
      } else {
        key = store.newKey();
        await store.set(slot, key);
      }
    } catch {
      // Never send a request that cannot be safely retried after a restart.
      throw new SubmissionStorageError();
    }

    await createMatch(payload, key);

    try {
      if ((await store.get(slot)) !== key) return;
      try {
        await store.remove(slot);
      } catch {
        // A store that refuses deletion may still allow invalidating the old key.
        await store.set(slot, "");
      }
    } catch {
      // The server already saved this game. Cleanup must not prompt a resubmit.
    }
  };
}
