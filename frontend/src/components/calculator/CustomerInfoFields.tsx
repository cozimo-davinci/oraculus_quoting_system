import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LetterLimit } from '@/components/ui/viora/letter-limit';
import { Loader2, MapPin } from 'lucide-react';
import { useDebounce } from 'use-debounce';
import { useAddressSuggestions } from '@/app/hooks/useAddressSuggestions';

export interface CustomerFormValues {
  quoteName?: string;
  customerName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  province: string;
  postalCode: string;
  notes: string;
}

interface CustomerInfoFieldsProps {
  values: CustomerFormValues;
  onChange: (patch: Partial<CustomerFormValues>) => void;
  showQuoteName?: boolean;
  quoteNameRequired?: boolean;
  compact?: boolean;
  disabled?: boolean;
}

function formatPhoneInput(value: string): string {
  const rawNums = value.replace(/[^\d]/g, '');
  if (rawNums.length <= 3) return rawNums.length > 0 ? `(${rawNums}` : '';
  if (rawNums.length <= 6) return `(${rawNums.slice(0, 3)})-${rawNums.slice(3)}`;
  return `(${rawNums.slice(0, 3)})-${rawNums.slice(3, 6)}-${rawNums.slice(6, 10)}`;
}

export function CustomerInfoFields({
  values,
  onChange,
  showQuoteName = false,
  quoteNameRequired = false,
  compact = false,
  disabled = false,
}: CustomerInfoFieldsProps) {
  const blurTimerRef = useRef<number | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const isAddressFocusedRef = useRef(false);
  const [isAddressActivelyEditing, setIsAddressActivelyEditing] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [dropdownPos, setDropdownPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUpward: boolean;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    };
  }, []);
  const quoteNameId = useId();
  const customerNameId = useId();
  const emailId = useId();
  const phoneId = useId();
  const addressId = useId();
  const cityId = useId();
  const provinceId = useId();
  const postalCodeId = useId();
  const notesId = useId();

  const [debouncedAddress] = useDebounce(
    disabled || !isAddressActivelyEditing ? '' : values.address,
    350
  );

  const {
    suggestions,
    showSuggestions,
    setShowSuggestions,
    isFetchingSuggestions,
    handleSuggestionClick,
    isSelectingRef,
  } = useAddressSuggestions(
    debouncedAddress,
    (details) => {
      if (!disabled) onChange(details);
    },
    {
      enabled: !disabled && isAddressActivelyEditing,
      shouldOpenOnFetch: () => isAddressFocusedRef.current,
      onSelectComplete: () => {
        setIsAddressActivelyEditing(false);
        setHighlightedIndex(-1);
      },
    }
  );

  const isDropdownVisible = !disabled && showSuggestions && suggestions.length > 0;

  const updateDropdownPos = useCallback(() => {
    const inputEl = addressInputRef.current;
    if (!inputEl) return;
    const rect = inputEl.getBoundingClientRect();
    const gap = 6;
    const margin = 12;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < 160 && spaceAbove > spaceBelow;
    const available = Math.max(120, Math.min(240, (openUpward ? spaceAbove : spaceBelow) - gap));
    setDropdownPos({
      top: openUpward ? rect.top - gap : rect.bottom + gap,
      left: rect.left,
      width: rect.width,
      maxHeight: available,
      openUpward,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isDropdownVisible) return;
    updateDropdownPos();
    const handleReposition = () => updateDropdownPos();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isDropdownVisible, updateDropdownPos, suggestions.length]);

  const handleField = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (disabled) return;
    const { name, value } = e.target;
    let next = value;
    if (name === 'postalCode') next = value.toUpperCase();
    else if (name === 'phone') next = formatPhoneInput(value);
    onChange({ [name]: next } as Partial<CustomerFormValues>);
  };

  const inputCls = compact
    ? 'h-9 text-base sm:text-sm bg-background border-input text-foreground'
    : 'h-10 text-base sm:text-sm bg-background border-input text-foreground';
  const labelCls = 'text-xs font-semibold text-muted-foreground tracking-wide uppercase';

  return (
    <fieldset disabled={disabled} className={`${compact ? 'space-y-3' : 'space-y-4'} min-w-0 border-0 p-0 m-0 ${disabled ? 'opacity-75' : ''}`}>
      {showQuoteName && (
        <div className="space-y-1.5">
          <Label htmlFor={quoteNameId} className="text-xs font-bold text-primary tracking-wider uppercase">
            Quote Name {quoteNameRequired && <span className="text-destructive">*</span>}
          </Label>
          <Input
            id={quoteNameId}
            name="quoteName"
            required={quoteNameRequired}
            placeholder="e.g. Smith Residence Reno"
            value={values.quoteName || ''}
            onChange={handleField}
            className={compact ? 'h-9 text-base sm:text-sm bg-background border-input text-foreground font-medium' : 'h-11 text-base bg-background border-input text-foreground font-medium'}
          />
        </div>
      )}

      <div className={compact ? 'grid grid-cols-1 md:grid-cols-3 gap-3' : 'space-y-4'}>
        <div className="space-y-1.5">
          <Label htmlFor={customerNameId} className={labelCls}>Customer Name</Label>
          <Input
            id={customerNameId}
            name="customerName"
            placeholder="Dalibor Shelby"
            value={values.customerName}
            onChange={handleField}
            className={inputCls}
          />
        </div>

        <div className={compact ? 'space-y-1.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-4'}>
          {compact ? (
            <>
              <Label htmlFor={emailId} className={labelCls}>Email Address</Label>
              <Input
                id={emailId}
                name="email"
                type="email"
                placeholder="customer@email.com"
                value={values.email}
                onChange={handleField}
                className={inputCls}
              />
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={emailId} className={labelCls}>Email Address</Label>
                <Input
                  id={emailId}
                  name="email"
                  type="email"
                  placeholder="customer@email.com"
                  value={values.email}
                  onChange={handleField}
                  className={inputCls}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={phoneId} className={labelCls}>Phone Number</Label>
                <Input
                  id={phoneId}
                  name="phone"
                  placeholder="(555)-123-4567"
                  value={values.phone}
                  onChange={handleField}
                  className={inputCls}
                />
              </div>
            </>
          )}
        </div>

        {compact && (
          <div className="space-y-1.5">
            <Label htmlFor={phoneId} className={labelCls}>Phone Number</Label>
            <Input
              id={phoneId}
              name="phone"
              placeholder="(555)-123-4567"
              value={values.phone}
              onChange={handleField}
              className={inputCls}
            />
          </div>
        )}
      </div>

      <div className={compact ? 'grid grid-cols-1 md:grid-cols-4 gap-3' : 'space-y-4'}>
        <div className={compact ? 'space-y-1.5 relative md:col-span-2' : 'space-y-1.5 relative'}>
          <Label htmlFor={addressId} className={labelCls}>Installation Address</Label>
          <div className="relative">
            <Input
              ref={addressInputRef}
              id={addressId}
              name="address"
              value={values.address}
              onChange={(e) => {
                isSelectingRef.current = false;
                setIsAddressActivelyEditing(true);
                setHighlightedIndex(-1);
                handleField(e);
              }}
              onFocus={() => {
                isAddressFocusedRef.current = true;
                if (blurTimerRef.current !== null) {
                  window.clearTimeout(blurTimerRef.current);
                  blurTimerRef.current = null;
                }
                if (!disabled && isAddressActivelyEditing && suggestions.length > 0) {
                  setShowSuggestions(true);
                }
              }}
              onBlur={() => {
                isAddressFocusedRef.current = false;
                if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
                blurTimerRef.current = window.setTimeout(() => {
                  setShowSuggestions(false);
                  setHighlightedIndex(-1);
                }, 150);
              }}
              onKeyDown={(e) => {
                if (!isDropdownVisible) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
                } else if (e.key === 'Enter' && highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
                  e.preventDefault();
                  const chosen = suggestions[highlightedIndex];
                  void handleSuggestionClick(
                    chosen.placePrediction?.placeId || '',
                    chosen.placePrediction?.text?.text || ''
                  );
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowSuggestions(false);
                  setHighlightedIndex(-1);
                }
              }}
              placeholder="Start typing address..."
              className={`${inputCls} ${isFetchingSuggestions && !disabled ? 'pr-8' : ''}`}
              autoComplete="off"
              role="combobox"
              aria-expanded={isDropdownVisible}
              aria-autocomplete="list"
            />
            {isFetchingSuggestions && !disabled && (
              <div className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              </div>
            )}
          </div>
          {isDropdownVisible &&
            dropdownPos &&
            typeof document !== 'undefined' &&
            createPortal(
              <ul
                role="listbox"
                style={{
                  position: 'fixed',
                  top: dropdownPos.top,
                  left: dropdownPos.left,
                  width: dropdownPos.width,
                  maxHeight: dropdownPos.maxHeight,
                  transform: dropdownPos.openUpward ? 'translateY(-100%)' : undefined,
                }}
                className="z-[90] overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl custom-scrollbar"
              >
                {suggestions.map((suggestion, index) => {
                  const fullText = suggestion.placePrediction?.text?.text || '';
                  const commaIdx = fullText.indexOf(',');
                  const primaryText = commaIdx > 0 ? fullText.slice(0, commaIdx) : fullText;
                  const secondaryText = commaIdx > 0 ? fullText.slice(commaIdx + 1).trim() : '';
                  const isActive = index === highlightedIndex;
                  return (
                    <li
                      key={suggestion.placePrediction?.placeId || index}
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void handleSuggestionClick(suggestion.placePrediction?.placeId || '', fullText);
                      }}
                      className={`flex items-start gap-2.5 rounded-lg px-3 py-2 cursor-pointer text-sm transition-colors ${
                        isActive ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/70 text-popover-foreground'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 leading-snug">
                        <span className="font-medium block truncate">{primaryText}</span>
                        {secondaryText && (
                          <span className="text-xs text-muted-foreground block truncate">{secondaryText}</span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>,
              document.body
            )}
        </div>

        {compact ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={cityId} className={labelCls}>City / Prov</Label>
              <div className="flex gap-1.5">
                <Input id={cityId} name="city" placeholder="Toronto" value={values.city} onChange={handleField} className={`${inputCls} flex-1`} />
                <Input id={provinceId} name="province" placeholder="ON" value={values.province} onChange={handleField} className={`${inputCls} w-16`} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={postalCodeId} className={labelCls}>Postal Code</Label>
              <Input id={postalCodeId} name="postalCode" placeholder="A1A 1A1" value={values.postalCode} onChange={handleField} className={`${inputCls} uppercase`} />
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor={cityId} className={labelCls}>City</Label>
                <Input id={cityId} name="city" placeholder="Toronto" value={values.city} onChange={handleField} className={inputCls} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={provinceId} className={labelCls}>Province</Label>
                <Input id={provinceId} name="province" placeholder="ON" value={values.province} onChange={handleField} className={inputCls} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={postalCodeId} className={labelCls}>Postal Code</Label>
                <Input id={postalCodeId} name="postalCode" placeholder="A1A 1A1" value={values.postalCode} onChange={handleField} className={`${inputCls} uppercase`} />
              </div>
            </div>
          </>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={notesId} className={labelCls}>General Project Notes (Shown on Page 1 of PDF)</Label>
          <LetterLimit current={(values.notes || '').length} max={4000} showFrom={1} />
        </div>
        <Textarea
          id={notesId}
          name="notes"
          maxLength={4000}
          placeholder="Special delivery instructions, site access, or quote-wide terms..."
          value={values.notes}
          onChange={handleField}
          className={compact ? 'min-h-[60px] text-base sm:text-sm bg-background border-input text-foreground resize-y' : 'min-h-[84px] text-base sm:text-sm bg-background border-input text-foreground resize-y'}
        />
      </div>
    </fieldset>
  );
}
