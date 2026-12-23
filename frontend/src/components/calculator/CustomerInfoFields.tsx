import React, { useEffect, useId, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LetterLimit } from '@/components/ui/viora/letter-limit';
import { Loader2 } from 'lucide-react';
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

export function formatPhoneInput(value: string): string {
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

  const [debouncedAddress] = useDebounce(disabled ? '' : values.address, 400);

  const {
    suggestions,
    showSuggestions,
    setShowSuggestions,
    isFetchingSuggestions,
    handleSuggestionClick,
    isSelectingRef,
  } = useAddressSuggestions(debouncedAddress, (details) => {
    if (!disabled) onChange(details);
  });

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
          <Input
            id={addressId}
            name="address"
            value={values.address}
            onChange={(e) => {
              isSelectingRef.current = false;
              handleField(e);
            }}
            onFocus={() => {
              if (!disabled && suggestions.length > 0) setShowSuggestions(true);
            }}
            onBlur={() => {
              if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
              blurTimerRef.current = window.setTimeout(() => setShowSuggestions(false), 200);
            }}
            placeholder="Start typing address..."
            className={inputCls}
            autoComplete="off"
          />
          {isFetchingSuggestions && !disabled && (
            <div className="absolute right-3 top-8">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          )}
          {!disabled && showSuggestions && suggestions.length > 0 && (
            <ul className="absolute z-50 w-full bg-popover border border-border rounded-lg shadow-lg mt-1 max-h-56 overflow-y-auto">
              {suggestions.map((suggestion, index) => (
                <li
                  key={suggestion.placePrediction?.placeId || index}
                  className="px-3.5 py-2.5 cursor-pointer hover:bg-accent text-sm text-popover-foreground border-b border-border/50 last:border-b-0"
                  onClick={() =>
                    handleSuggestionClick(
                      suggestion.placePrediction?.placeId || '',
                      suggestion.placePrediction?.text?.text || ''
                    )
                  }
                >
                  {suggestion.placePrediction?.text?.text}
                </li>
              ))}
            </ul>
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
