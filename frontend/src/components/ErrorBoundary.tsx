import { AlertTriangle, RotateCcw, Trash2 } from "lucide-react";
import { Component, type ReactNode } from "react";
import { STORAGE_KEY } from "../state/useLoopStore";

export interface ErrorBoundaryProps {
  children: ReactNode;
  onReload?: () => void;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message?.trim() || "An unexpected studio error occurred.",
    };
  }

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  private handleResetWorkspace = (): void => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted browser environments.
    }
    if (this.props.onReset) {
      this.props.onReset();
      return;
    }
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--mc-shell)] p-6 text-[#e8e8e8]">
        <div className="w-full max-w-md rounded-[8px] border border-[#34343c] bg-[var(--mc-panel)] p-6 shadow-2xl">
          <div role="alert">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-rose-500/40 bg-rose-500/15 text-rose-300">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-[14px] font-bold tracking-[0.02em] text-[#f4f4f5]">
                  Bar1 ran into an unexpected error
                </h1>
                <p className="text-[11px] text-[var(--mc-text-muted)]">
                  Your saved local loop is kept intact if you reload.
                </p>
              </div>
            </div>

            {this.state.errorMessage && (
              <p className="mc-mono mt-4 rounded-[5px] border border-[#2c2c34] bg-[#141418] px-3 py-2 text-[11px] leading-relaxed text-[#c4c4cc]">
                {this.state.errorMessage}
              </p>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={this.handleResetWorkspace}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-[6px] border border-rose-500/50 bg-rose-500/15 px-3 text-[11.5px] font-semibold text-rose-200 transition hover:bg-rose-500/25"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Workspace
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-[6px] border border-[#e0861c] bg-[var(--mc-orange)] px-3.5 text-[11.5px] font-bold text-[#161618] transition hover:bg-[#ffb057]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reload
            </button>
          </div>
        </div>
      </main>
    );
  }
}
