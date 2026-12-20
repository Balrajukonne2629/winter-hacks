import React from 'react';
import { BookOpen, CheckCircle2, RefreshCw, X } from 'lucide-react';

function formatShortDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export function recipeCounts(recipe) {
  const ings = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
  const vague = ings.filter((i) => i.isVague);
  const confirmed = vague.filter((i) => i.confirmed);
  return { totalVague: vague.length, confirmedVague: confirmed.length };
}

export default function Sidebar({
  recipes,
  selectedId,
  loading,
  onSelect,
  onRefresh,
  mobileOpen,
  onCloseMobile,
}) {
  const listContent = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--color-hearth-line)]">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[var(--color-cream-muted)]" />
          <h2 className="text-[13px] font-semibold tracking-tight text-[var(--color-cream)]">
            Saved Recipes
          </h2>
          <span className="tabular-nums text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--color-hearth-elevated)] text-[var(--color-cream-muted)]">
            {recipes.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="p-1.5 rounded-lg text-[var(--color-cream-muted)] hover:text-[var(--color-cream)] hover:bg-[var(--color-hearth-elevated)] transition-colors cursor-pointer"
            aria-label="Refresh saved recipes from DynamoDB"
            title="Refresh from DynamoDB"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden p-1.5 rounded-lg text-[var(--color-cream-muted)] hover:text-[var(--color-cream)] hover:bg-[var(--color-hearth-elevated)] transition-colors cursor-pointer"
              aria-label="Close recipes drawer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <nav aria-label="Saved recipes list" className="flex-1 overflow-y-auto pr-1 space-y-1">
        {recipes.length === 0 ? (
          <div className="py-6 px-2 space-y-1.5">
            <p className="text-[13px] font-medium text-[var(--color-cream-soft)]">
              Your recipe diary is empty
            </p>
            <p className="text-xs leading-relaxed text-[var(--color-cream-muted)]">
              Saved recipes load live from DynamoDB once you extract a commentary or run the Gajar ka Halwa demo.
            </p>
          </div>
        ) : (
          recipes.map((recipe) => {
            const { totalVague, confirmedVague } = recipeCounts(recipe);
            const active = selectedId === recipe.recipeId;
            const allDone = totalVague > 0 && confirmedVague === totalVague;
            return (
              <button
                key={recipe.recipeId}
                type="button"
                onClick={() => {
                  onSelect(recipe);
                  onCloseMobile?.();
                }}
                aria-current={active ? 'true' : undefined}
                className={`w-full text-left rounded-lg px-3 py-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-hearth-elevated)] ring-1 ring-[var(--color-hearth-line-strong)]'
                    : 'hover:bg-[var(--color-hearth-surface)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p
                    className={`font-heirloom text-[15px] leading-snug font-semibold line-clamp-2 ${
                      active ? 'text-[var(--color-cream)]' : 'text-[var(--color-cream-soft)]'
                    }`}
                  >
                    {recipe.title}
                  </p>
                  <span className="shrink-0 text-[11px] font-mono tabular-nums text-[var(--color-cream-muted)] mt-0.5">
                    {formatShortDate(recipe.createdAt)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--color-cream-muted)] truncate">
                    {recipe.dish}
                  </span>
                  {totalVague > 0 && (
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-mono tabular-nums ${
                        allDone
                          ? 'text-[var(--color-cardamom)]'
                          : 'text-[var(--color-saffron)]'
                      }`}
                    >
                      {allDone && <CheckCircle2 className="h-3 w-3" />}
                      {confirmedVague}/{totalVague}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside
        aria-label="Saved recipes"
        className="hidden lg:block w-72 shrink-0 border-r border-[var(--color-hearth-line)] pr-6"
      >
        <div className="sticky top-[84px] max-h-[calc(100vh-112px)] flex flex-col">
          {listContent}
        </div>
      </aside>

      {/* Mobile collapsible drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <button
            type="button"
            aria-label="Dismiss recipes drawer"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 w-[min(85vw,320px)] h-full bg-[var(--color-hearth-rail)] border-r border-[var(--color-hearth-line)] p-5 shadow-2xl">
            {listContent}
          </aside>
        </div>
      )}
    </>
  );
}
