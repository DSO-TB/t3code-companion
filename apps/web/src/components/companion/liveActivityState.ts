import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails } from "../../state/threads";
import { type LiveActivity, liveActivity } from "./liveActivity.logic";

/**
 * How many agents are followed at once. Following one streams its thread, as opening it would, so
 * a project with dozens running follows the most recently active.
 */
export const MAX_FOLLOWED_AGENTS = 12;

type FollowedThreads = ReadonlyArray<readonly [environmentId: EnvironmentId, threadId: ThreadId]>;

const liveActivitiesAtom = Atom.family((key: string) => {
  const threads = JSON.parse(key) as FollowedThreads;
  return Atom.make((get): ReadonlyMap<string, LiveActivity> => {
    const activities = new Map<string, LiveActivity>();
    for (const [environmentId, threadId] of threads) {
      const ref = { environmentId, threadId };
      activities.set(
        scopedThreadKey(ref),
        liveActivity(get(environmentThreadDetails.quietVisibleTurnItemsAtom(ref))),
      );
    }
    return activities;
  }).pipe(
    // Most updates to a thread leave what it is doing unchanged.
    Atom.withEquality(Equal.equals),
    Atom.setIdleTTL(0),
    Atom.withLabel(`companion-live-activities:${key}`),
  );
});

/** What each of these threads is doing now, by scoped thread key. */
export function useLiveActivities(
  refs: ReadonlyArray<ScopedThreadRef>,
): ReadonlyMap<string, LiveActivity> {
  const threads: FollowedThreads = refs
    .slice(0, MAX_FOLLOWED_AGENTS)
    .map((ref) => [ref.environmentId, ref.threadId] as const)
    .toSorted((a, b) => (a[1] < b[1] ? -1 : 1));
  return useAtomValue(liveActivitiesAtom(JSON.stringify(threads)));
}
