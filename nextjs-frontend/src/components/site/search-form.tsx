import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';

interface SearchFormProps {
  /** Current query, when rendered on the catalogue page. */
  defaultValue?: string;
  placeholder?: string;
  label?: string;
  /** Compact pill for the header; full-width card with a button for the catalogue hero. */
  variant?: 'header' | 'hero';
  autoFocus?: boolean;
  className?: string;
  id?: string;
  /** Extra query params to carry into the search, for example the active catalogue filters. */
  hiddenParams?: [string, string][];
}

export const MAX_QUERY_LENGTH = 80;

/**
 * Plain GET form to /freebies?q=. Works without JavaScript and keeps the query in the URL, so the
 * catalogue page is the single owner of search state.
 */
export function SearchForm({
  defaultValue = '',
  placeholder = 'Search freebies',
  label = 'Search freebies',
  variant = 'header',
  autoFocus = false,
  className,
  id = 'site-search',
  hiddenParams = [],
}: SearchFormProps) {
  const isHero = variant === 'hero';
  return (
    <form
      action="/freebies"
      method="get"
      role="search"
      aria-label={isHero ? 'Search the catalogue' : label}
      className={cn('flex items-center gap-2', className)}
    >
      {hiddenParams.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="group relative min-w-0 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground transition-colors duration-200 group-focus-within:text-foreground"
        />
        <input
          id={id}
          name="q"
          type="search"
          defaultValue={defaultValue}
          placeholder={placeholder}
          maxLength={MAX_QUERY_LENGTH}
          autoFocus={autoFocus}
          className={cn(
            'w-full border text-sm text-foreground transition-[background-color,border-color,box-shadow] duration-200 placeholder:text-muted-foreground hover:border-foreground/25',
            isHero
              ? 'h-14 rounded-card border-border bg-card pl-11 pr-28 shadow-card focus:border-foreground/30'
              : 'h-11 rounded-pill border-border/80 bg-muted/75 pl-10 pr-4 hover:bg-card focus:bg-card'
          )}
        />
        {isHero && (
          <button
            type="submit"
            className="absolute right-2 top-1/2 h-10 -translate-y-1/2 rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-[background-color,transform] duration-200 hover:bg-cta-hover"
          >
            Search
          </button>
        )}
      </div>
      {!isHero && (
        <button type="submit" className="sr-only">
          Search
        </button>
      )}
    </form>
  );
}
