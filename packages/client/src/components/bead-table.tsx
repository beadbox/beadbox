"use client"

import {
  Archive,
  Bot,
  Bug,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  FileText,
  Flag,
  Ghost,
  GitMerge,
  Hexagon,
  Layers,
  ListTodo,
  Loader2,
  MessageSquare,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Truck,
  UserCog,
  Waves,
  Wrench,
  Zap,
} from "lucide-react"
import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react"
import { projectBeadKey } from "@/lib/aggregate"
import { CopyableId } from "@/components/copyable-id"
import { Checkbox } from "@/components/ui/checkbox"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useViewport } from "@/hooks/use-viewport"
import { describeDueAt, type DueDisplay } from "@/lib/due-format"
import { type BadgeConfig, getStatusConfig, PillBadge, priorityConfig } from "@/lib/badge-config"
import { getUnreadReason, isBeadUnread } from "@/lib/local-storage"
import type { GateInfo } from "@/lib/molecule-phases"
import type { Bead, BeadPriority, ReadState } from "@/lib/types"
import { makeKeyer } from "@/lib/stable-key"
import { beadSize } from "@/lib/bead-size"
import { acceptArchiveClick } from "@/lib/archive-click-guard"
import { cn } from "@/lib/utils"
import { describeDeadline } from "@/lib/waiting"

export type BeadSource = { id: string; name: string }
type SourceForBead = (bead: Bead) => BeadSource | undefined
const keyFor = (bead: Bead, sourceForBead?: SourceForBead) => {
  const source = sourceForBead?.(bead)
  return source ? projectBeadKey(source.id, bead.id) : bead.id
}

interface BeadTableProps {
  beads: Bead[]
  sourceForBead?: SourceForBead
  flat?: boolean
  onBeadClick: (bead: Bead) => void
  onArchive?: (beadId: string) => Promise<void>
  onDelete?: (beadId: string) => void
  epicId: string
  onDragStart?: (beadId: string) => void
  onDragEnd?: () => void
  draggedBeadId?: string | null
  expandedBeads?: Set<string>
  onToggleBead?: (beadId: string) => void
  focusedItemId?: string | null
  onFocusItem?: (id: string | null) => void
  selectedBeadId?: string | null
  showWaves?: boolean
  readState?: ReadState
  // bb-y729: optional bulk-select wiring. When present, renders a checkbox
  // column. Callers that opt out (omitting these) keep the legacy layout.
  // Each BeadTable instance derives its own select-all/indeterminate state
  // from `selectedIds` ∩ its own `beads` — selection set itself is shared
  // across mount sites by the page-level owner.
  selectedIds?: Set<string>
  onToggleSelect?: (beadId: string) => void
  onToggleSelectAll?: (visibleIds: string[]) => void
}

interface Wave {
  wave: number
  beads: Bead[]
}

function computeWaves(beads: Bead[], sourceForBead?: SourceForBead): Wave[] {
  if (beads.length === 0) return []

  // Build set of sibling IDs (beads in this list)
  const siblingIds = new Set(beads.map((b) => keyFor(b, sourceForBead)))

  // Map each bead to its local blockers (blockedBy entries that are siblings)
  const localBlockers = new Map<string, Set<string>>()
  for (const bead of beads) {
    const blockers = new Set<string>()
    if (bead.blockedBy) {
      for (const dep of bead.blockedBy) {
        const source = sourceForBead?.(bead)
        const depKey = source ? projectBeadKey(source.id, dep.id) : dep.id
        if (siblingIds.has(depKey)) {
          blockers.add(depKey)
        }
      }
    }
    localBlockers.set(keyFor(bead, sourceForBead), blockers)
  }

  // Topological level assignment
  const waveOf = new Map<string, number>()
  const assigned = new Set<string>()

  // Iteratively assign waves
  let currentWave = 1
  let remaining = [...beads]

  while (remaining.length > 0) {
    const thisWave: string[] = []

    for (const bead of remaining) {
      const blockers = localBlockers.get(keyFor(bead, sourceForBead))!
      // All local blockers must already be assigned to a previous wave
      const allBlockersResolved = [...blockers].every((b) => assigned.has(b))
      if (allBlockersResolved) {
        thisWave.push(keyFor(bead, sourceForBead))
      }
    }

    // If no beads could be assigned, we have a cycle. Dump all remaining into current wave.
    if (thisWave.length === 0) {
      for (const bead of remaining) {
        waveOf.set(keyFor(bead, sourceForBead), currentWave)
      }
      break
    }

    for (const id of thisWave) {
      waveOf.set(id, currentWave)
      assigned.add(id)
    }

    remaining = remaining.filter((b) => !assigned.has(keyFor(b, sourceForBead)))
    currentWave++
  }

  // Group beads by wave, preserving original order within each wave
  const waveGroups = new Map<number, Bead[]>()
  for (const bead of beads) {
    const w = waveOf.get(keyFor(bead, sourceForBead)) ?? 1
    if (!waveGroups.has(w)) {
      waveGroups.set(w, [])
    }
    waveGroups.get(w)!.push(bead)
  }

  // Sort by wave number and return
  return Array.from(waveGroups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([wave, waveBeads]) => ({ wave, beads: waveBeads }))
}

// Depth-based left border colors for nested subtasks
const depthBorderColors = [
  "",
  "border-l-2 border-l-blue-500/50",
  "border-l-2 border-l-cyan-500/50",
  "border-l-2 border-l-teal-500/50",
  "border-l-2 border-l-emerald-500/50",
]

interface BeadRowProps {
  sourceForBead?: SourceForBead
  flat?: boolean
  bead: Bead
  depth: number
  onBeadClick: (bead: Bead) => void
  onArchive?: (beadId: string) => Promise<void>
  onDelete?: (beadId: string) => void
  epicId: string
  onDragStart?: (beadId: string) => void
  onDragEnd?: () => void
  draggedBeadId?: string | null
  expandedBeads?: Set<string>
  onToggleBead?: (beadId: string) => void
  focusedItemId?: string | null
  onFocusItem?: (id: string | null) => void
  selectedBeadId?: string | null
  readState?: ReadState
  selectedIds?: Set<string>
  onToggleSelect?: (beadId: string) => void
}

// RPC replies and filtered trees contain fresh objects, including Dates.
// Compare their acyclic RPC JSON values without serializing another board copy.
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
  )
}

function rowContentKey(props: RowContentProps): string {
  return props.source ? projectBeadKey(props.source.id, props.bead.id) : props.bead.id
}

function sameRowState(a: RowContentProps, b: RowContentProps): boolean {
  const key = rowContentKey(a)
  if (key !== rowContentKey(b)) return false
  if (
    a.expandedBeads?.has(key) !== b.expandedBeads?.has(key) ||
    a.selectedIds?.has(key) !== b.selectedIds?.has(key) ||
    (a.focusedItemId === key) !== (b.focusedItemId === key) ||
    (a.selectedBeadId === key) !== (b.selectedBeadId === key) ||
    (a.draggedBeadId === key) !== (b.draggedBeadId === key) ||
    a.unreadReason !== b.unreadReason
  )
    return false
  return true
}

type RowContentProps = Omit<BeadRowProps, "sourceForBead" | "readState"> & {
  unreadReason: string | null
  getBead: () => Bead
  source?: BeadSource
  sourced: boolean
  hasChildren: boolean | undefined
  due: DueDisplay | null
  deadline: string
}

function sameRow(a: RowContentProps, b: RowContentProps): boolean {
  return (
    a.sourced === b.sourced &&
    a.hasChildren === b.hasChildren &&
    sameValue(a.due, b.due) &&
    a.deadline === b.deadline &&
    sameValue(a.source, b.source) &&
    a.flat === b.flat &&
    a.depth === b.depth &&
    a.epicId === b.epicId &&
    a.onBeadClick === b.onBeadClick &&
    a.onArchive === b.onArchive &&
    a.onDelete === b.onDelete &&
    a.onDragStart === b.onDragStart &&
    a.onDragEnd === b.onDragEnd &&
    a.onToggleBead === b.onToggleBead &&
    a.onFocusItem === b.onFocusItem &&
    a.onToggleSelect === b.onToggleSelect &&
    a.getBead === b.getBead &&
    sameValue(a.bead, b.bead) &&
    sameRowState(a, b)
  )
}

type RowCallbacks = Pick<
  BeadRowProps,
  | "onBeadClick"
  | "onArchive"
  | "onDelete"
  | "onDragStart"
  | "onDragEnd"
  | "onToggleBead"
  | "onFocusItem"
  | "onToggleSelect"
>

// Event handlers read the latest committed page callbacks. Tree refreshes can
// replace their closures without invalidating every memoized row.
function useRowCallbacks(callbacks: RowCallbacks): RowCallbacks {
  const latest = useRef(callbacks)
  useLayoutEffect(() => {
    latest.current = callbacks
  })
  const stable = useMemo<RowCallbacks>(
    () => ({
      onBeadClick: (bead) => latest.current.onBeadClick(bead),
      onArchive: async (id) => {
        await latest.current.onArchive?.(id)
      },
      onDelete: (id) => latest.current.onDelete?.(id),
      onDragStart: (id) => latest.current.onDragStart?.(id),
      onDragEnd: () => latest.current.onDragEnd?.(),
      onToggleBead: (id) => latest.current.onToggleBead?.(id),
      onFocusItem: (id) => latest.current.onFocusItem?.(id),
      onToggleSelect: (id) => latest.current.onToggleSelect?.(id),
    }),
    [],
  )
  return {
    ...stable,
    onArchive: callbacks.onArchive ? stable.onArchive : undefined,
    onDelete: callbacks.onDelete ? stable.onDelete : undefined,
    onDragStart: callbacks.onDragStart ? stable.onDragStart : undefined,
    onDragEnd: callbacks.onDragEnd ? stable.onDragEnd : undefined,
    onToggleBead: callbacks.onToggleBead ? stable.onToggleBead : undefined,
    onFocusItem: callbacks.onFocusItem ? stable.onFocusItem : undefined,
    onToggleSelect: callbacks.onToggleSelect ? stable.onToggleSelect : undefined,
  }
}

const BeadRowContent = memo(function BeadRowContent({
  getBead,
  source,
  sourced,
  hasChildren,
  due,
  deadline,
  bead,
  depth,
  onBeadClick,
  onArchive,
  onDelete,
  epicId,
  onDragStart,
  onDragEnd,
  draggedBeadId,
  expandedBeads,
  onToggleBead,
  focusedItemId,
  onFocusItem,
  selectedBeadId,
  unreadReason,
  selectedIds,
  onToggleSelect,
}: RowContentProps) {
  const { isMobile } = useViewport()
  const size = beadSize(bead)
  const [isArchiving, setIsArchiving] = useState(false)
  const rowKey = source ? projectBeadKey(source.id, bead.id) : bead.id
  const isSelected = selectedIds?.has(rowKey) ?? false
  const isExpanded = expandedBeads?.has(rowKey) ?? false
  const borderColor = depthBorderColors[Math.min(depth, depthBorderColors.length - 1)]
  const indentPadding = depth > 0 ? `${Math.min(depth, 4) * 16}px` : undefined

  return (
    <>
      <div
        draggable={!sourced}
        data-item-id={rowKey}
        data-project-id={source?.id}
        data-bead-id={source ? bead.id : undefined}
        onDragStart={(e) => {
          e.dataTransfer.setData(
            "application/x-bead-move",
            JSON.stringify({ beadId: bead.id, sourceEpicId: epicId, type: "bead" }),
          )
          e.dataTransfer.effectAllowed = "move"
          onDragStart?.(bead.id)
        }}
        onDragEnd={() => onDragEnd?.()}
        className={cn(
          "bead-row group flex items-center gap-x-2 gap-y-1 px-3 py-2 border-b border-border/50 hover:bg-white/5 cursor-grab active:cursor-grabbing transition-colors select-none",
          borderColor,
          hasChildren && "bg-white/[0.05]",
          draggedBeadId === rowKey && "opacity-50",
          focusedItemId === rowKey && "ring-1 ring-primary/60 border-l-2 border-l-primary",
          selectedBeadId === rowKey && "bg-primary/15",
        )}
        style={{ paddingLeft: indentPadding ? `calc(0.75rem + ${indentPadding})` : undefined }}
        onClick={() => {
          onFocusItem?.(rowKey)
          onBeadClick(getBead())
        }}
      >
        {/* bb-y729: bulk-select checkbox (only when wired by parent) */}
        {onToggleSelect && (
          <div
            className="bead-row-select shrink-0 flex items-center"
            onClick={(e) => {
              e.stopPropagation()
            }}
          >
            <Checkbox
              checked={isSelected}
              onCheckedChange={() => onToggleSelect(rowKey)}
              aria-label={`Select bead ${bead.id}`}
            />
          </div>
        )}
        {/* Row 1: chevron + ID + type */}
        <div className="bead-row-id flex items-center gap-1 shrink-0">
          {hasChildren ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleBead?.(rowKey)
                  }}
                  className={cn(
                    "p-0.5 -ml-1 mr-1 text-muted-foreground hover:text-foreground transition-colors",
                    isMobile && "min-h-[44px] min-w-[44px] flex items-center justify-center",
                  )}
                >
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {isExpanded ? "Collapse subtasks" : "Expand subtasks"}
              </TooltipContent>
            </Tooltip>
          ) : depth > 0 || hasChildren === false ? (
            <span className="w-5 -ml-1 mr-1" />
          ) : null}
          <CopyableId id={bead.id} />
        </div>
        <div className="bead-row-type shrink-0">
          <PillBadge
            config={
              typeConfig[bead.type] ?? {
                label: bead.type,
                className: "bg-slate-500/20 text-slate-400 border-slate-500/40",
                icon: <Hexagon className="h-3 w-3" />,
              }
            }
          />
        </div>
        {bead.specId && (
          <Tooltip>
            <TooltipTrigger asChild>
              <FileText className="h-3.5 w-3.5 text-muted-foreground/50 shrink-0" />
            </TooltipTrigger>
            <TooltipContent>{bead.specId}</TooltipContent>
          </Tooltip>
        )}
        {due && (
          <Tooltip>
            <TooltipTrigger asChild>
              <CalendarClock
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  due.overdue ? "text-red-400" : "text-muted-foreground/50",
                )}
              />
            </TooltipTrigger>
            <TooltipContent>Due: {due.text}</TooltipContent>
          </Tooltip>
        )}
        {/* beadbox-9d4: T-shirt size from the estimate (revised wins); unsized shown plainly */}
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              role="img"
              aria-label={size.label}
              data-bead-size={size.size ?? "unsized"}
              className={cn(
                "bead-row-size shrink-0 inline-flex h-4 min-w-[1.375rem] items-center justify-center rounded px-1 text-[10px] font-semibold leading-none tabular-nums",
                size.size
                  ? "border border-border/60 bg-muted/40 text-muted-foreground"
                  : "border border-dashed border-amber-500/50 text-amber-500/80",
              )}
            >
              {size.size ?? "?"}
            </span>
          </TooltipTrigger>
          <TooltipContent>{size.tooltip}</TooltipContent>
        </Tooltip>

        {/* Spacer for wide layout */}
        <div className="bead-row-spacer flex-1" />

        {/* Archive button */}
        {onArchive && (
          <div className="bead-row-archive shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`Archive bead ${bead.id}`}
                  disabled={isArchiving}
                  onClick={(e) => {
                    e.stopPropagation()
                    // The row leaves at once (beadbox-d6l): ignore a double-click's
                    // second click, which would land on the row that slid up.
                    if (!acceptArchiveClick(e)) return
                    setIsArchiving(true)
                    onArchive(rowKey).finally(() => setIsArchiving(false))
                  }}
                  className={cn(
                    "p-1.5 rounded hover:bg-amber-500/20 text-muted-foreground hover:text-amber-400 transition-colors opacity-0 group-hover:opacity-100",
                    isMobile &&
                      "min-h-[44px] min-w-[44px] flex items-center justify-center opacity-100",
                  )}
                >
                  {isArchiving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Archive className="h-4 w-4" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>Archive bead</TooltipContent>
            </Tooltip>
          </div>
        )}
        {/* Delete button */}
        {onDelete && (
          <div className="bead-row-delete shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`Delete bead ${bead.id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onDelete(rowKey)
                  }}
                  className={cn(
                    "p-1.5 rounded hover:bg-red-500/20 text-muted-foreground hover:text-red-400 transition-colors opacity-0 group-hover:opacity-100",
                    isMobile &&
                      "min-h-[44px] min-w-[44px] flex items-center justify-center opacity-100",
                  )}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Delete bead</TooltipContent>
            </Tooltip>
          </div>
        )}

        {/* Row 2: title + dependency chip + status + priority + assignee */}
        <div className="bead-row-title text-left flex items-start gap-2">
          {unreadReason ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="shrink-0 w-1.5 h-1.5 mt-[0.55rem] rounded-full bg-blue-400" />
              </TooltipTrigger>
              <TooltipContent>{unreadReason}</TooltipContent>
            </Tooltip>
          ) : (
            <span className="shrink-0 w-1.5 h-1.5 mt-[0.55rem]" />
          )}
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              data-bead-title=""
              title={bead.title}
              className="bead-title-text font-medium text-foreground/70"
            >
              {bead.title}
            </span>
            {source && (
              <span
                title={source.name}
                data-testid="project-badge"
                className="max-w-40 min-w-0 shrink truncate rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground"
              >
                {source.name}
              </span>
            )}
            {(bead as Bead & { gate?: GateInfo }).gate && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    data-testid="gate-chip"
                    className={cn(
                      "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0",
                      (bead as Bead & { gate?: GateInfo }).gate!.status === "closed"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-amber-500/15 text-amber-400",
                    )}
                  >
                    <ShieldCheck className="h-3 w-3" />
                    {(bead as Bead & { gate?: GateInfo }).gate!.type}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {(bead as Bead & { gate?: GateInfo }).gate!.status === "closed"
                    ? "Gate resolved"
                    : "Gate pending"}{" "}
                  ({(bead as Bead & { gate?: GateInfo }).gate!.id})
                </TooltipContent>
              </Tooltip>
            )}
            {bead.type === "gate" && bead.status !== "closed" && bead.gateWait?.deadline && (
              <span
                className="text-[10px] text-muted-foreground/70 shrink-0"
                data-testid="gate-deadline"
              >
                {deadline}
              </span>
            )}
            {bead.orphanedFromEpic && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-muted/40 text-muted-foreground/60 border border-muted-foreground/20 min-w-0 max-w-[180px] truncate">
                    <Ghost className="h-3 w-3 shrink-0" />
                    <span className="truncate">{bead.orphanedFromEpic.title}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Parent epic is closed or archived: {bead.orphanedFromEpic.id}
                </TooltipContent>
              </Tooltip>
            )}
            {bead.blockedBy && bead.blockedBy.length > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-500/10 text-slate-400 border border-slate-500/20 min-w-0 max-w-[200px] truncate">
                    after{" "}
                    {bead.blockedBy
                      .map((dep) => {
                        const depParts = dep.id.split(".")
                        const beadParts = bead.id.split(".")
                        if (
                          depParts.length > 1 &&
                          beadParts.length > 1 &&
                          depParts[0] === beadParts[0]
                        ) {
                          return "." + depParts.slice(1).join(".")
                        }
                        return dep.id
                      })
                      .join(", ")}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Blocked by {bead.blockedBy.map((dep) => dep.id).join(", ")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
        <div className="bead-row-status shrink-0">
          <PillBadge config={getStatusConfig(bead.status)} status={bead.status} />
        </div>
        <div className="bead-row-priority shrink-0">
          <PillBadge config={priorityConfig[bead.priority]} />
        </div>
        {bead.rigName && (
          <div className="bead-row-rig shrink-0" title={bead.rigName}>
            <span className="text-xs text-muted-foreground/60 font-mono">{bead.rigName}</span>
          </div>
        )}
        <div
          className="bead-row-assignee shrink-0 text-muted-foreground text-sm"
          title={bead.assignee || undefined}
        >
          {bead.assignee || (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-muted-foreground/40 cursor-default">-</span>
              </TooltipTrigger>
              <TooltipContent>Unassigned</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
    </>
  )
}, sameRow)

// Traverse expanded children outside the expensive row memo boundary. A child
// edit can update that row without rendering its unchanged ancestor's controls.
function BeadRow(props: BeadRowProps) {
  const latestBead = useRef(props.bead)
  useLayoutEffect(() => {
    latestBead.current = props.bead
  }, [props.bead])
  const getBead = useCallback(() => latestBead.current, [])
  // Keep full trees and lookup closures out of memoized snapshots. The latest
  // bead stays in the ref above for click handlers, without retaining history.
  const { bead, sourceForBead, readState, ...rowProps } = props
  // A skipped row render keeps its old props. Retain only this row's display
  // value rather than pinning a whole-board read-state generation per row.
  const unreadReason =
    readState && isBeadUnread(bead, readState) ? (getUnreadReason(bead, readState) ?? "Unread") : null
  const { children, ...fields } = bead
  // Refresh-driven clock output must stay outside the controls' memo boundary.
  const due = bead.dueAt ? describeDueAt(bead.dueAt) : null
  const deadline =
    bead.type === "gate" && bead.status !== "closed" && bead.gateWait?.deadline
      ? describeDeadline(bead.gateWait.deadline)
      : ""
  const childKey = makeKeyer()
  const expanded = !props.flat && props.expandedBeads?.has(keyFor(props.bead, props.sourceForBead))
  return (
    <>
      <BeadRowContent
        {...rowProps}
        bead={fields}
        unreadReason={unreadReason}
        source={sourceForBead?.(bead)}
        sourced={!!sourceForBead}
        hasChildren={!props.flat && children && children.length > 0}
        getBead={getBead}
        due={due}
        deadline={deadline}
      />
      {expanded &&
        props.bead.children?.map((child) => (
          <BeadRow
            {...props}
            key={childKey(keyFor(child, props.sourceForBead))}
            bead={child}
            depth={props.depth + 1}
          />
        ))}
    </>
  )
}

const typeConfig: Record<string, BadgeConfig> = {
  bug: {
    label: "Bug",
    className: "bg-red-500/20 text-red-400 border-red-500/40",
    icon: <Bug className="h-3 w-3" />,
  },
  task: {
    label: "Task",
    className: "bg-blue-500/20 text-blue-400 border-blue-500/40",
    icon: <ListTodo className="h-3 w-3" />,
  },
  feature: {
    label: "Feature",
    className: "bg-purple-500/20 text-purple-400 border-purple-500/40",
    icon: <Sparkles className="h-3 w-3" />,
  },
  epic: {
    label: "Epic",
    className: "bg-amber-500/20 text-amber-400 border-amber-500/40",
    icon: <Layers className="h-3 w-3" />,
  },
  milestone: {
    label: "Milestone",
    className: "bg-sky-500/20 text-sky-400 border-sky-500/40",
    icon: <Flag className="h-3 w-3" />,
  },
  chore: {
    label: "Chore",
    className: "bg-slate-500/20 text-slate-400 border-slate-500/40",
    icon: <Wrench className="h-3 w-3" />,
  },
  message: {
    label: "Message",
    className: "bg-cyan-500/20 text-cyan-400 border-cyan-500/40",
    icon: <MessageSquare className="h-3 w-3" />,
  },
  gate: {
    label: "Gate",
    className: "bg-green-500/20 text-green-400 border-green-500/40",
    icon: <ShieldCheck className="h-3 w-3" />,
  },
  "merge-request": {
    label: "MR",
    className: "bg-teal-500/20 text-teal-400 border-teal-500/40",
    icon: <GitMerge className="h-3 w-3" />,
  },
  molecule: {
    label: "Molecule",
    className: "bg-pink-500/20 text-pink-400 border-pink-500/40",
    icon: <Hexagon className="h-3 w-3" />,
  },
  agent: {
    label: "Agent",
    className: "bg-violet-500/20 text-violet-400 border-violet-500/40",
    icon: <Bot className="h-3 w-3" />,
  },
  role: {
    label: "Role",
    className: "bg-sky-500/20 text-sky-400 border-sky-500/40",
    icon: <UserCog className="h-3 w-3" />,
  },
  rig: {
    label: "Rig",
    className: "bg-orange-500/20 text-orange-400 border-orange-500/40",
    icon: <Server className="h-3 w-3" />,
  },
  convoy: {
    label: "Convoy",
    className: "bg-lime-500/20 text-lime-400 border-lime-500/40",
    icon: <Truck className="h-3 w-3" />,
  },
  event: {
    label: "Event",
    className: "bg-rose-500/20 text-rose-400 border-rose-500/40",
    icon: <Zap className="h-3 w-3" />,
  },
}

export function BeadTable({
  sourceForBead,
  flat,
  beads,
  onBeadClick,
  onArchive,
  onDelete,
  epicId,
  onDragStart,
  onDragEnd,
  draggedBeadId,
  expandedBeads,
  onToggleBead,
  focusedItemId,
  onFocusItem,
  selectedBeadId,
  showWaves,
  readState,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
}: BeadTableProps) {
  const rowCallbacks = useRowCallbacks({
    onBeadClick,
    onArchive,
    onDelete,
    onDragStart,
    onDragEnd,
    onToggleBead,
    onFocusItem,
    onToggleSelect,
  })
  const waves = showWaves ? computeWaves(beads, sourceForBead) : null
  const useWaveView = waves && waves.length >= 2

  const rowKey = makeKeyer()
  const renderBeadRow = (bead: Bead, index: number) => (
    <BeadRow
      key={rowKey(keyFor(bead, sourceForBead))}
      bead={bead}
      sourceForBead={sourceForBead}
      flat={flat}
      depth={0}
      epicId={epicId}
      draggedBeadId={draggedBeadId}
      expandedBeads={expandedBeads}
      focusedItemId={focusedItemId}
      selectedBeadId={selectedBeadId}
      readState={readState}
      selectedIds={selectedIds}
      {...rowCallbacks}
    />
  )

  // bb-y729: derive this table's own select-all state from the shared
  // `selectedIds` ∩ this table's top-level beads (children counted only when
  // expanded would over-collect; first cut keeps select-all to top-level
  // rows the user can see in the header view).
  const visibleIds = beads.map((b) => keyFor(b, sourceForBead))
  let selectedHits = 0
  if (selectedIds) {
    for (const id of visibleIds) {
      if (selectedIds.has(id)) selectedHits++
    }
  }
  const headerCheckedState: boolean | "indeterminate" =
    visibleIds.length === 0
      ? false
      : selectedHits === visibleIds.length
        ? true
        : selectedHits > 0
          ? "indeterminate"
          : false

  return (
    <div className="bead-table-container">
      {/* Header row: hidden on narrow, visible on wide */}
      <div className="bead-row-header items-center gap-2 px-3 py-2 text-xs text-muted-foreground border-b border-border/50">
        {onToggleSelectAll && (
          <div className="bead-row-select-header shrink-0 flex items-center">
            <Checkbox
              checked={headerCheckedState}
              onCheckedChange={() => onToggleSelectAll(visibleIds)}
              aria-label="Select all visible beads"
            />
          </div>
        )}
        <div className="w-24 shrink-0 pl-5">ID</div>
        <div className="w-20 shrink-0">Type</div>
        <div className="flex-1">Title</div>
        <div className="w-28 shrink-0">Status</div>
        <div className="w-24 shrink-0">Priority</div>
        <div className="w-24 shrink-0">Assignee</div>
        {onDelete && <div className="w-10 shrink-0"></div>}
      </div>
      {/* Bead rows */}
      <div>
        {useWaveView
          ? waves.map((wave) => (
              <div
                key={`wave-${wave.wave}`}
                className={cn(
                  "border-b border-border/20",
                  wave.wave % 2 === 0 && "bg-white/[0.025]",
                )}
              >
                <div className="flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground/60">
                  <div className="flex-1 border-t border-border/40" />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="uppercase tracking-wider font-semibold shrink-0 text-muted-foreground/50 flex items-center gap-1.5">
                        <Waves className="h-3 w-3" />
                        Wave {wave.wave}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>Beads in this wave can run in parallel</TooltipContent>
                  </Tooltip>
                  <div className="flex-1 border-t border-border/40" />
                </div>
                {wave.beads.map(renderBeadRow)}
              </div>
            ))
          : beads.map(renderBeadRow)}
      </div>
    </div>
  )
}
