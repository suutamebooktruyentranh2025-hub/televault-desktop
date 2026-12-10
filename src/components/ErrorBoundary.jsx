import React from 'react';
import { I18nContext } from '../context/I18nContext';

export class ErrorBoundary extends React.Component {
  static contextType = I18nContext;

  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      copied: false,
    };
    this._copyTimer = null;
  }

  componentWillUnmount() {
    if (this._copyTimer) {
      clearTimeout(this._copyTimer);
      this._copyTimer = null;
    }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an unhandled error:', error, errorInfo);
    this.setState({ errorInfo });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleCopy = () => {
    const errorDetails = `${this.state.error?.toString() || ''}\n\nStack:\n${this.state.error?.stack || ''}\n\nComponent Stack:\n${this.state.errorInfo?.componentStack || ''}`;
    navigator.clipboard?.writeText(errorDetails).then(() => {
      if (this._copyTimer) clearTimeout(this._copyTimer);
      this.setState({ copied: true });
      this._copyTimer = setTimeout(() => {
        this._copyTimer = null;
        this.setState({ copied: false });
      }, 2000);
    }).catch(() => {});
  };

  render() {
    if (this.state.hasError) {
      const t = this.context?.t || ((k) => k);

      return (
        <div className="min-h-screen w-full flex items-center justify-center bg-zinc-950 text-zinc-100 p-6 select-none">
          <div className="max-w-md w-full bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl p-6 flex flex-col items-center text-center space-y-5 animate-in fade-in duration-300">
            {/* Warning Icon */}
            <div className="w-14 h-14 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
              <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
              </svg>
            </div>

            {/* Title & Description */}
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold tracking-tight text-white">
                {t('errorBoundaryTitle')}
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {t('errorBoundarySubtitle')}
              </p>
            </div>

            {/* Error detail accordion */}
            {this.state.error && (
              <details className="w-full text-left bg-zinc-950/60 border border-zinc-800/80 rounded-lg p-3 text-xs text-zinc-400">
                <summary className="cursor-pointer font-medium hover:text-zinc-300 transition-colors py-0.5">
                  {t('errorBoundaryDetails')}
                </summary>
                <div className="mt-2.5 overflow-x-auto max-h-36 font-mono text-[11px] text-rose-300/90 whitespace-pre-wrap select-text bg-zinc-900/50 p-2 rounded">
                  {this.state.error.toString()}
                  {this.state.error.stack && `\n${this.state.error.stack}`}
                </div>
              </details>
            )}

            {/* Action buttons */}
            <div className="w-full flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium text-sm transition-all shadow-lg shadow-blue-600/20 active:scale-[0.98] cursor-pointer"
              >
                {t('errorBoundaryReload')}
              </button>
              {this.state.error && (
                <button
                  type="button"
                  onClick={this.handleCopy}
                  className="py-2.5 px-3.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium text-sm transition-all border border-zinc-700/60 cursor-pointer"
                >
                  {this.state.copied ? t('errorBoundaryCopied') : t('errorBoundaryCopy')}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
