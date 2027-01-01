import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Globe, Link2, Loader2 } from 'lucide-react';
import type { LinkPreviewDTO } from '@sliding-doors/shared';
import API from '@/services/api';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { cn } from '@/lib/utils';

function getDisplayHostPath(rawUrl: string): { host: string; path: string } {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = `${parsed.pathname}${parsed.hash || ''}`.replace(/\/$/, '');
    return { host, path: path && path !== '/' ? path : '' };
  } catch {
    return { host: rawUrl, path: '' };
  }
}

interface LinkHoverPreviewProps {
  url: string;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom';
}

/**
 * Wraps any link trigger with a lazy-loaded Open Graph hover preview card.
 * Fetches metadata from `/api/chat/link-preview` only when hovered/focused and caches for 30 min.
 */
export function LinkHoverPreview({
  url,
  children,
  align = 'start',
  side = 'top',
}: LinkHoverPreviewProps) {
  const [open, setOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [iconFailed, setIconFailed] = useState(false);

  const fallbackInfo = getDisplayHostPath(url);

  const { data, isLoading } = useQuery<LinkPreviewDTO>({
    queryKey: ['chat', 'link-preview', url],
    queryFn: async () => {
      const { data: res } = await API.get<{ preview: LinkPreviewDTO }>('/chat/link-preview', {
        params: { url },
      });
      return res.preview;
    },
    enabled: open,
    staleTime: 30 * 60_000,
    retry: false,
  });

  const title = data?.title || fallbackInfo.host;
  const siteName = data?.siteName || fallbackInfo.host;
  const description = data?.description || null;
  const imageUrl = !imgFailed ? data?.image || null : null;
  const faviconUrl = !iconFailed ? data?.favicon || null : null;

  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={220} closeDelay={140}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent
        align={align}
        side={side}
        sideOffset={8}
        className="w-72 sm:w-80 overflow-hidden rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-xl"
      >
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="block group/lp focus-visible:outline-none"
        >
          {imageUrl && (
            <div className="h-32 w-full overflow-hidden border-b border-border/70 bg-muted">
              <img
                src={imageUrl}
                alt={title}
                loading="lazy"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover transition-transform duration-300 group-hover/lp:scale-[1.03]"
              />
            </div>
          )}

          <div className="p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5 min-w-0">
                {faviconUrl ? (
                  <img
                    src={faviconUrl}
                    alt=""
                    onError={() => setIconFailed(true)}
                    className="h-3.5 w-3.5 rounded-xs shrink-0"
                  />
                ) : (
                  <Globe className="h-3.5 w-3.5 shrink-0 text-primary" />
                )}
                <span className="truncate font-medium">{siteName}</span>
              </span>
              {isLoading ? (
                <Loader2 className="h-3 w-3 animate-spin shrink-0 text-muted-foreground" />
              ) : (
                <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground group-hover/lp:text-primary transition-colors" />
              )}
            </div>

            <div className="text-xs font-bold leading-snug text-foreground line-clamp-2 group-hover/lp:text-primary transition-colors">
              {title}
            </div>

            {description && (
              <p className="text-[11px] leading-relaxed text-muted-foreground line-clamp-2">
                {description}
              </p>
            )}

            <div className="truncate pt-0.5 font-mono text-[10px] text-muted-foreground/80">
              {fallbackInfo.host}
              {fallbackInfo.path}
            </div>
          </div>
        </a>
      </HoverCardContent>
    </HoverCard>
  );
}

/**
 * Interactive chip shown inside the chat composer whenever one or more URLs are detected in draft text.
 * Highlights the URL visually as a link and shows its rich LinkHoverPreview card on hover.
 */
export function ComposerLinkChip({ url, className }: { url: string; className?: string }) {
  const { host, path } = getDisplayHostPath(url);
  return (
    <LinkHoverPreview url={url} side="top" align="start">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          'inline-flex max-w-[230px] items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/15 hover:border-primary/45',
          className
        )}
      >
        <Link2 className="h-3 w-3 shrink-0" />
        <span className="truncate">
          {host}
          {path}
        </span>
        <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
      </a>
    </LinkHoverPreview>
  );
}
