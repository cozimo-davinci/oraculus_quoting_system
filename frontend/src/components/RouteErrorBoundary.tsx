import { useRouteError, isRouteErrorResponse, useNavigate } from 'react-router-dom';
import { AlertTriangle, Home, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WORKSPACE_BRAND } from '@/constants/brand';
import { isChunkLoadError } from '@/lib/lazyWithRetry';

interface RouteErrorBoundaryProps {
  embedded?: boolean;
}

export function RouteErrorBoundary({ embedded = false }: RouteErrorBoundaryProps) {
  const error = useRouteError();
  const navigate = useNavigate();

  const isChunkError = isChunkLoadError(error);
  const isNotFound = isRouteErrorResponse(error) && error.status === 404;

  const title = isChunkError
    ? 'New Version Available'
    : isNotFound
      ? 'Page Not Found'
      : 'Something Went Wrong';

  const description = isChunkError
    ? `A newer version of ${WORKSPACE_BRAND.name} was deployed while this tab was open. Reload the page to load the latest files.`
    : isNotFound
      ? 'The page you are looking for does not exist or may have moved.'
      : 'An unexpected error occurred while rendering this page. Reloading usually resolves the issue.';

  const detailMessage =
    !isChunkError && !isNotFound
      ? isRouteErrorResponse(error)
        ? `${error.status} ${error.statusText}`.trim()
        : error instanceof Error
          ? error.message
          : null
      : null;

  const handleReload = () => {
    window.location.reload();
  };

  const handleGoHome = () => {
    if (isChunkError) {
      // Perform a full navigation so the browser fetches fresh HTML + chunk hashes.
      window.location.assign('/dashboard');
      return;
    }
    navigate('/dashboard', { replace: true });
  };

  return (
    <div
      className={
        embedded
          ? 'flex flex-1 min-h-[60vh] items-center justify-center p-4'
          : 'min-h-dvh bg-background text-foreground flex items-center justify-center p-4'
      }
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 sm:p-8 shadow-sm text-center space-y-5">
        <div
          className={`mx-auto flex h-12 w-12 items-center justify-center rounded-xl ${
            isChunkError
              ? 'bg-primary/10 text-primary'
              : 'bg-destructive/10 text-destructive'
          }`}
        >
          {isChunkError ? (
            <Sparkles className="h-6 w-6" />
          ) : (
            <AlertTriangle className="h-6 w-6" />
          )}
        </div>

        <div className="space-y-2">
          <h1 className="text-lg font-semibold tracking-tight text-card-foreground">
            {title}
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {description}
          </p>
        </div>

        {detailMessage && import.meta.env.DEV && (
          <pre className="rounded-lg bg-muted/60 border border-border px-3 py-2 text-left text-xs text-muted-foreground overflow-x-auto whitespace-pre-wrap break-words">
            {detailMessage}
          </pre>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
          <Button onClick={handleReload} className="w-full sm:w-auto">
            <RefreshCw className="h-4 w-4" />
            Reload Page
          </Button>
          <Button variant="outline" onClick={handleGoHome} className="w-full sm:w-auto">
            <Home className="h-4 w-4" />
            Go to Dashboard
          </Button>
        </div>
      </div>
    </div>
  );
}
