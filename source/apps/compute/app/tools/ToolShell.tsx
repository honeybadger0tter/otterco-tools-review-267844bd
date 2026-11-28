import type { ReactNode } from "react";
import { TOOLS_PATH } from "@/lib/compute/tool-routes";

export function ToolShell({ className, wrapClass, mainId, title, description, structuredData, children, index = false }: {
  className: string;
  wrapClass: string;
  mainId: string;
  title: string;
  description: string;
  structuredData?: unknown;
  children: ReactNode;
  index?: boolean;
}) {
  return <div className={`tool-shell ${className}`}>
    {structuredData !== undefined && <script type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replaceAll("<", "\\u003c") }} />}
    <a className="tool-skip-link" href={`#${mainId}`}>Skip to main content</a>
    <header className="tool-header">
      <div className={wrapClass}>
        <a className="tool-wordmark" href="/compute"><strong>OtterCo</strong> Compute</a>
        {!index && <nav aria-label="Tool navigation">
          <a href={TOOLS_PATH}>All tools</a>
          <a href="#tool-guide">Guide</a>
        </nav>}
      </div>
    </header>
    <main className={wrapClass} id={mainId} tabIndex={-1}>
      <header className="tool-intro"><h1>{title}</h1><p>{description}</p></header>
      {children}
    </main>
    <footer className="tool-footer">
      <div className={wrapClass}><span>OtterCo Compute</span><a href="/compute/privacy">Privacy</a></div>
    </footer>
  </div>;
}

export function SampleData({ onClear }: { onClear: () => void }) {
  return <div className="tool-sample">
    <span>Sample data</span>
    <button type="button" onClick={onClear} aria-label="Clear sample data">Clear sample</button>
  </div>;
}
