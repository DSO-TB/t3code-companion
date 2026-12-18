import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";

import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";

const HEIGHT_KEY = "t3code.companion.agentsHeight";
const HeightSchema = Schema.NullOr(Schema.Finite);
const MIN_HEIGHT = 112;
const KEY_STEP = 24;

function readHeight(): number | null {
  try {
    return getLocalStorageItem(HEIGHT_KEY, HeightSchema);
  } catch (error) {
    console.error("Could not read the agents panel height.", error);
    return null;
  }
}

function writeHeight(height: number | null): void {
  try {
    setLocalStorageItem(HEIGHT_KEY, height, HeightSchema);
  } catch (error) {
    console.error("Could not save the agents panel height.", error);
  }
}

/**
 * The strip along the bottom. It is as tall as what it holds, up to two fifths of the window, until
 * the user drags its top edge; a double-click on the edge goes back to that. With nothing above it,
 * it fills the window.
 */
export function BottomDock(props: { readonly fill: boolean; readonly children: ReactNode }) {
  const gt = useGT();
  const [height, setHeight] = useState(readHeight);
  const hostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; startHeight: number; height: number | null } | null>(
    null,
  );

  const clamp = (next: number) => {
    const available = hostRef.current?.parentElement?.clientHeight ?? Number.POSITIVE_INFINITY;
    return Math.round(Math.max(MIN_HEIGHT, Math.min(available * 0.8, next)));
  };
  const commit = (next: number | null) => {
    setHeight(next);
    writeHeight(next);
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = hostRef.current;
    if (event.button !== 0 || host === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startY: event.clientY, startHeight: host.offsetHeight, height: null };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null) return;
    const delta = drag.startY - event.clientY;
    if (drag.height === null && Math.abs(delta) < 3) return;
    drag.height = clamp(drag.startHeight + delta);
    setHeight(drag.height);
  };
  const onDragEnd = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag !== null && drag.height !== null) commit(drag.height);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const current = hostRef.current?.offsetHeight ?? MIN_HEIGHT;
    commit(clamp(current + (event.key === "ArrowUp" ? KEY_STEP : -KEY_STEP)));
  };

  return (
    <div
      ref={hostRef}
      className={cn(
        "relative flex flex-col",
        props.fill ? "min-h-0 flex-1" : "shrink-0 border-t",
        !props.fill && (height === null ? "max-h-2/5" : "max-h-4/5"),
      )}
      style={props.fill ? undefined : { minHeight: MIN_HEIGHT, height: height ?? undefined }}
    >
      {props.fill ? null : (
        <div
          role="separator"
          aria-label={gt`Resize the agents panel`}
          aria-orientation="horizontal"
          aria-valuenow={height ?? undefined}
          tabIndex={0}
          className="group absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize touch-none select-none focus-visible:outline-hidden"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          onLostPointerCapture={onDragEnd}
          onDoubleClick={() => commit(null)}
          onKeyDown={onKeyDown}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary/60 group-active:bg-primary/60"
          />
        </div>
      )}
      {props.children}
    </div>
  );
}
