"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, Search, X } from "lucide-react";

/**
 * Admin search combobox: replaces <select> elements that load everything in memory.
 *
 * Fetch lazy via `/api/admin/content/search` quand l'utilisateur tape (debounce 250ms).
 * Can also fetch at mount (loadOnOpen=true) to show the first results.
 *
 * Contrat :
 *   - `type` : course | chapter | lesson | quest | challenge
 *   - `value`: the currently selected ID (or slug/code, defined by the integration)
 *   - `onChange(item)`: selected item (full object) OR null on "Effacer"
 *   - `valueField`: defaults to "id", can be "slug" or "code" to drive the returned key
 *   - `extraParams`: extra params injected into the URL (e.g. courseSlug=xxx to
 *     restrict a chapter picker to a specific course)
 *   - `displayItem`: (item) => node for custom row rendering
 *   - `selectedLabel`: label shown when a value is selected but the item is not loaded
 *     (e.g. after hydration when only the id is known). Optional.
 */

export interface SearchItem {
  id: string;
  title: string;
  subtitle?: string;
  parentTitle?: string;
  meta?: string;
  status?: string;
  slug?: string;
  code?: string;
  parentSlug?: string;
}

interface Props {
  type: "course" | "chapter" | "lesson" | "quest" | "challenge";
  value: string | null;
  onChange: (item: SearchItem | null) => void;
  valueField?: "id" | "slug" | "code";
  placeholder?: string;
  extraParams?: Record<string, string | undefined>;
  selectedLabel?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
}

const DEBOUNCE_MS = 250;
const PAGE_SIZE = 10;

export function SearchableSelect({
  type,
  value,
  onChange,
  valueField = "id",
  placeholder = "Rechercher…",
  extraParams,
  selectedLabel,
  disabled,
  required,
  id,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [selectedItem, setSelectedItem] = useState<SearchItem | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Fetch with debounce: re-runs when query/extraParams change while the popup is open.
  useEffect(() => {
    if (!open) return;
    const myId = ++requestIdRef.current;
    const timer = setTimeout(() => {
      void fetchResults(query, myId);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, type, JSON.stringify(extraParams ?? {})]);

  // If the value changes from outside, try to find it among known items
  // to keep the display. Otherwise fall back to selectedLabel.
  useEffect(() => {
    if (value === null) {
      setSelectedItem(null);
      return;
    }
    const existing = items.find((it) => keyOf(it) === value);
    if (existing) setSelectedItem(existing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, items, valueField]);

  const keyOf = (it: SearchItem): string => {
    if (valueField === "slug" && it.slug) return it.slug;
    if (valueField === "code" && it.code) return it.code;
    return it.id;
  };

  const fetchResults = async (q: string, myId: number) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ type, limit: String(PAGE_SIZE) });
      if (q.trim().length > 0) params.set("q", q.trim());
      if (extraParams) {
        for (const [k, v] of Object.entries(extraParams)) {
          if (v) params.set(k, v);
        }
      }
      const res = await fetch(`/api/admin/content/search?${params.toString()}`, {
        credentials: "include",
      });
      if (myId !== requestIdRef.current) return; // stale response
      if (!res.ok) throw new Error(`Erreur ${res.status}`);
      const data = (await res.json()) as { items: SearchItem[]; total: number };
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      if (myId !== requestIdRef.current) return;
      setError(e instanceof Error ? e.message : "Erreur de recherche.");
      setItems([]);
    } finally {
      if (myId === requestIdRef.current) setLoading(false);
    }
  };

  const select = (item: SearchItem) => {
    setSelectedItem(item);
    onChange(item);
    setOpen(false);
    setQuery("");
  };

  const clear = () => {
    setSelectedItem(null);
    onChange(null);
    setQuery("");
  };

  const displayText = selectedItem
    ? selectedItem.title
    : selectedLabel && value
      ? selectedLabel
      : "";

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger */}
      <button
        type="button"
        id={id}
        onClick={() => !disabled && setOpen(!open)}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-required={required}
        className="flex w-full items-center gap-2 rounded-md border bg-background px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="min-w-0 flex-1 truncate">
          {displayText || <span className="text-muted-foreground">{placeholder}</span>}
        </span>
        {selectedItem && !disabled && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              clear();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                clear();
              }
            }}
            aria-label="Effacer la sélection"
            className="inline-flex cursor-pointer text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </span>
        )}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>

      {/* Popup: opaque, floats above and can grow wider than its container
          (grille) si besoin. `min-w-full` suit la largeur du trigger ; une
          largeur fixe plus confortable (480px ou viewport - padding) évite
          qu'un contenu voisin (colonne droite d'une grille) soit visible et
          perturbe la lecture. `isolation: isolate` empêche le clipping par
          un ancêtre overflow-hidden / transform. */}
      {open && (
        <div
          style={{ isolation: "isolate", width: "min(480px, calc(100vw - 2rem))" }}
          className="absolute left-0 top-full z-[100] mt-1 min-w-full overflow-hidden rounded-md border border-border bg-background text-foreground shadow-xl ring-1 ring-black/5 dark:ring-white/10"
        >
          <div className="border-b bg-background p-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={placeholder}
                className="w-full rounded-sm border bg-background py-1 pl-7 pr-2 text-sm text-foreground"
              />
            </div>
          </div>
          <ul
            role="listbox"
            className="max-h-72 overflow-y-auto bg-background"
          >
            {loading && (
              <li className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" />
                Chargement…
              </li>
            )}
            {!loading && error && (
              <li className="px-3 py-2 text-xs text-destructive">{error}</li>
            )}
            {!loading && !error && items.length === 0 && (
              <li className="px-3 py-4 text-center text-xs text-muted-foreground">
                {query ? `Aucun résultat pour « ${query} ».` : "Aucun contenu — commence à taper."}
              </li>
            )}
            {!loading &&
              !error &&
              items.map((it) => {
                const key = keyOf(it);
                const isSelected = key === value;
                return (
                  <li key={it.id} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onClick={() => select(it)}
                      className={`flex w-full items-start gap-2 bg-background px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted ${
                        isSelected ? "bg-primary/10 hover:bg-primary/15" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium">{it.title}</span>
                          {it.status && (
                            <span
                              className={`rounded-full border px-1.5 py-0 text-[10px] ${
                                it.status === "PUBLISHED"
                                  ? "border-emerald-500/40 text-emerald-600"
                                  : "border-amber-500/40 text-amber-600"
                              }`}
                            >
                              {it.status === "PUBLISHED" ? "Publié" : "Brouillon"}
                            </span>
                          )}
                        </div>
                        {it.parentTitle && (
                          <div className="truncate text-[11px] text-muted-foreground">
                            ↳ {it.parentTitle}
                          </div>
                        )}
                        {it.subtitle && (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {it.subtitle}
                          </div>
                        )}
                        {it.meta && (
                          <div className="text-[10px] text-muted-foreground/70">{it.meta}</div>
                        )}
                      </div>
                      {isSelected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                      )}
                    </button>
                  </li>
                );
              })}
          </ul>
          {!loading && total > items.length && (
            <div className="border-t px-3 py-1.5 text-center text-[10px] text-muted-foreground">
              {items.length} affiché·s sur {total} — affine ta recherche
            </div>
          )}
        </div>
      )}
    </div>
  );
}
