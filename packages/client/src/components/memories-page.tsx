import { useNavigate } from "@tanstack/react-router"
import { BookOpen, Loader2, Search, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useActiveWorkspace } from "../hooks/use-active-workspace"
import { useAppHealth } from "../hooks/use-app-health"
import { useHasTrains } from "../hooks/use-has-trains"
import { useMemories, useRefreshMemories } from "../hooks/use-memories"
import { usePreferences } from "../hooks/use-preferences"
import { useUpdateChecker } from "../hooks/use-update-checker"
import { useHasWaiting } from "../hooks/use-waiting-gates"
import { filterMemories } from "../lib/memories"
import type { rpc } from "../lib/rpc"
import { tryViewSwitchShortcut } from "../lib/view-switch-keys"
import { Header } from "./header"
import { SettingsDialog } from "./settings-dialog"
import { useWorkspaceGate } from "./startup-gate"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { UpdateDialog } from "./update-dialog"

// Payload type derived from the server RPC contract so client and server cannot drift.
type Ok<T> = T extends { success: true; data: infer D } ? D : never
type MemoryItem = Ok<Awaited<ReturnType<typeof rpc.memories.listMemories>>>[number]

function MemoryCard({ memory }: { memory: MemoryItem }) {
  return (
    <li className="rounded-md border border-border px-4 py-3 space-y-2" data-testid="memory-card">
      <div className="flex items-center justify-between gap-3">
        <code
          className="font-mono text-xs font-medium text-foreground bg-accent/60 px-2 py-0.5 rounded break-all"
          data-testid="memory-key"
        >
          {memory.key}
        </code>
      </div>
      <p
        className="text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]"
        data-testid="memory-value"
      >
        {memory.value}
      </p>
    </li>
  )
}

function MemoriesBody({
  isLoading,
  isError,
  error,
  memories,
  filtered,
  searchQuery,
  onSearchChange,
  searchInputRef,
}: {
  isLoading: boolean
  isError: boolean
  error: unknown
  memories: MemoryItem[]
  filtered: MemoryItem[]
  searchQuery: string
  onSearchChange: (next: string) => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
}) {
  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground" data-testid="memories-loading">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading memories
      </div>
    )
  }

  if (isError) {
    return (
      <p className="text-destructive" data-testid="memories-error">
        Could not load memories: {error instanceof Error ? error.message : "unknown error"}
      </p>
    )
  }

  if (memories.length === 0) {
    return (
      <div
        className="rounded-md border border-border/60 px-5 py-8 text-center space-y-2"
        data-testid="memories-empty"
      >
        <p className="text-sm font-medium text-foreground">No memories stored in this workspace</p>
        <p className="text-xs text-muted-foreground">
          Add persistent context for agents with{" "}
          <code className="font-mono text-foreground">bd remember "insight" --key my-key</code>
        </p>
      </div>
    )
  }

  const trimmedQuery = searchQuery.trim()
  const countLabel = trimmedQuery
    ? `Showing ${filtered.length} of ${memories.length}`
    : `${memories.length} ${memories.length === 1 ? "memory" : "memories"}`

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                if (searchQuery) onSearchChange("")
                else searchInputRef.current?.blur()
              }
            }}
            placeholder="Filter memories by key or content..."
            aria-label="Filter memories"
            data-search-input
            data-testid="memories-search"
            className="pl-9 pr-8"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange("")
                searchInputRef.current?.focus()
              }}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums" data-testid="memories-count">
          {countLabel}
        </span>
      </div>

      {filtered.length === 0 ? (
        <div
          className="rounded-md border border-border/60 px-5 py-6 text-center space-y-2"
          data-testid="memories-no-matches"
        >
          <p className="text-sm text-muted-foreground">No memories matching "{trimmedQuery}"</p>
          <Button size="sm" variant="outline" onClick={() => onSearchChange("")}>
            Clear filter
          </Button>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Workspace memories" data-testid="memories-list">
          {filtered.map((memory) => (
            <MemoryCard key={memory.key} memory={memory} />
          ))}
        </ul>
      )}
    </div>
  )
}

export function MemoriesPage() {
  const { workspaces } = useWorkspaceGate()
  const navigate = useNavigate()
  const { health: appHealth } = useAppHealth()
  const prefs = usePreferences()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [manualRefreshing, setManualRefreshing] = useState(false)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const {
    updateAvailable,
    checking: updateChecking,
    checkNow: checkForUpdates,
    checkError: updateCheckError,
    dismissUpdate,
  } = useUpdateChecker({
    enabled: prefs.updateCheckEnabled,
    frequency: prefs.updateCheckFrequency,
  })

  const [currentWorkspace] = useActiveWorkspace(workspaces)
  const dbPath = currentWorkspace?.databasePath
  const { query, memories } = useMemories(dbPath, currentWorkspace?.mode)
  const refreshMemories = useRefreshMemories(dbPath)
  const handleManualRefresh = useCallback(async () => {
    setManualRefreshing(true)
    try {
      await refreshMemories()
    } finally {
      setManualRefreshing(false)
    }
  }, [refreshMemories])

  // Clear the filter when switching workspaces so a query from one project
  // never hides memories in the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset filter on workspace switch
  useEffect(() => {
    setSearchQuery("")
  }, [dbPath])

  const filtered = useMemo(() => filterMemories(memories, searchQuery), [memories, searchQuery])

  const hasTrains = useHasTrains(dbPath)
  const hasWaiting = useHasWaiting(dbPath)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "," && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setSettingsOpen(true)
        return
      }
      if (
        tryViewSwitchShortcut(e, {
          push: (to) => void navigate({ to: to as never }),
          hasTrains,
          hasWaiting,
        })
      ) {
        return
      }
      if ((e.key === "r" && (e.metaKey || e.ctrlKey) && !e.shiftKey) || e.key === "F5") {
        e.preventDefault()
        void handleManualRefresh()
        return
      }
      if (e.key === "f" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        if (searchInputRef.current) {
          e.preventDefault()
          searchInputRef.current.focus()
        }
        return
      }
      const isTyping =
        e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (e.key === "/" && !isTyping && !(e.metaKey || e.ctrlKey || e.altKey)) {
        if (searchInputRef.current) {
          e.preventDefault()
          searchInputRef.current.focus()
        }
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [navigate, hasTrains, hasWaiting, handleManualRefresh])

  return (
    <div className="h-full flex flex-col bg-background safe-area-inset">
      <Header
        currentWorkspace={
          currentWorkspace || { id: "", name: "Loading...", mode: "embedded" as const }
        }
        isRefreshing={manualRefreshing}
        isPending={query.isLoading}
        appHealth={appHealth}
        onRefresh={() => void handleManualRefresh()}
        updateAvailable={updateAvailable}
        onUpdateClick={() => setUpdateDialogOpen(true)}
        onSettingsOpen={() => setSettingsOpen(true)}
      />

      <main className="flex-1 overflow-y-auto mx-auto w-full max-w-6xl px-6 py-6 space-y-6">
        <div className="flex flex-wrap items-baseline gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5" />
            <h1 className="text-lg font-semibold">Memories</h1>
          </div>
          <span className="text-sm text-muted-foreground">
            Persistent workspace context from bd memories, injected at session startup by bd prime.
          </span>
        </div>

        <MemoriesBody
          // isPending, not isLoading: before the workspace resolves the query
          // is disabled with no data, and must not flash the empty state.
          isLoading={query.isPending}
          isError={query.isError}
          error={query.error}
          memories={memories}
          filtered={filtered}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchInputRef={searchInputRef}
        />
      </main>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        theme={prefs.theme}
        onThemeChange={prefs.handleThemeChange}
        zoomLevel={prefs.zoomLevel}
        onZoomChange={prefs.handleZoomChange}
        databasePath={dbPath}
        vimNavigationEnabled={prefs.vimEnabled}
        onVimNavigationChange={prefs.handleVimNavigationChange}
        updateCheckEnabled={prefs.updateCheckEnabled}
        onUpdateCheckEnabledChange={prefs.handleUpdateCheckEnabledChange}
        updateCheckFrequency={prefs.updateCheckFrequency}
        onUpdateCheckFrequencyChange={prefs.handleUpdateCheckFrequencyChange}
        updateAvailable={updateAvailable}
        updateChecking={updateChecking}
        updateCheckError={updateCheckError}
        onCheckForUpdates={checkForUpdates}
        onOpenUpdateDialog={() => setUpdateDialogOpen(true)}
      />

      {updateAvailable ? (
        <UpdateDialog
          open={updateDialogOpen}
          onOpenChange={setUpdateDialogOpen}
          updateInfo={updateAvailable}
          onDismiss={dismissUpdate}
          currentVersion={import.meta.env.VITE_APP_VERSION || "0.0.0"}
        />
      ) : null}
    </div>
  )
}
