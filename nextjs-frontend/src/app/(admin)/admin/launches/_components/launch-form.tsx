'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { createLaunchAction, updateLaunchAction } from '@/app/actions/admin/launch-actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  LAUNCH_COMMERCIAL_BASES,
  LAUNCH_STAGES,
  LAUNCH_STAGE_LABELS,
  launchFormSchema,
  type LaunchFormValues,
} from '@/lib/admin-catalogue/launch-schema';
import { Field } from '../../_components/form-field';
import { FormErrorSummary } from '../../_components/form-error-summary';
import { NativeSelect } from '../../_components/native-select';
import { useUnsavedChanges } from '../../_components/use-unsaved-changes';
import type { PickOption } from '../../_lib/pick-lists';

interface LaunchFormProps {
  mode: 'create' | 'edit';
  launchId?: string;
  initialValues: LaunchFormValues;
  merchants: PickOption[];
  categories: PickOption[];
  readOnly?: boolean;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-5 rounded-card border p-4 sm:p-6">
      <legend className="px-2 text-base font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

const BASIS_LABELS = {
  EDITORIAL: 'Editorial (no payment)',
  AFFILIATE: 'Affiliate commission',
  SPONSORED: 'Sponsored (shows Sponsored badge)',
} as const;

export function LaunchForm({
  mode,
  launchId,
  initialValues,
  merchants,
  categories,
  readOnly = false,
}: LaunchFormProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const summaryRef = useRef<HTMLDivElement>(null);

  const form = useForm<LaunchFormValues>({
    resolver: zodResolver(launchFormSchema),
    defaultValues: initialValues,
  });

  const features = useFieldArray({ control: form.control, name: 'keyFeatures' });
  const specs = useFieldArray({ control: form.control, name: 'specs' });
  const gallery = useFieldArray({ control: form.control, name: 'galleryImages' });

  const dirty = form.formState.isDirty;
  useUnsavedChanges(dirty && !readOnly);

  const heroImageUrl = useWatch({ control: form.control, name: 'heroImageUrl' });
  const heroImageAlt = useWatch({ control: form.control, name: 'heroImageAlt' });
  const errors = form.formState.errors;

  async function onSubmit(values: LaunchFormValues) {
    if (readOnly || submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const result =
        mode === 'create'
          ? await createLaunchAction(values)
          : await updateLaunchAction(launchId ?? '', values);

      if (!result.success) {
        if (result.fieldErrors) {
          for (const [key, msg] of Object.entries(result.fieldErrors)) {
            if (msg) {
              form.setError(key as keyof LaunchFormValues, { message: msg });
            }
          }
        }
        setFormError(result.error);
        requestAnimationFrame(() => summaryRef.current?.focus());
        return;
      }

      form.reset(values);
      toast({
        title: mode === 'create' ? 'Launch draft created' : 'Launch saved',
      });

      if (mode === 'create') {
        router.push(`/admin/launches/${result.data.id}`);
      } else {
        startRefresh(() => {
          router.refresh();
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
      <FormErrorSummary ref={summaryRef} message={formError} />

      <Section title="Basics">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="launch-title" label="Product title" required error={errors.title?.message}>
            {(aria) => (
              <Input
                id="launch-title"
                disabled={readOnly}
                placeholder="e.g. AeroBrew Precision Kettle"
                {...aria}
                {...form.register('title')}
              />
            )}
          </Field>

          <Field
            id="launch-slug"
            label="URL slug"
            hint={
              mode === 'create'
                ? 'Leave blank to generate from the title.'
                : 'Slugs are locked after creation so public links stay stable.'
            }
            error={errors.slug?.message}
          >
            {(aria) => (
              <Input
                id="launch-slug"
                disabled={readOnly || mode === 'edit'}
                placeholder="aerobrew-precision-kettle"
                {...aria}
                {...form.register('slug')}
              />
            )}
          </Field>
        </div>

        <Field id="launch-tagline" label="Tagline" required error={errors.tagline?.message}>
          {(aria) => (
            <Input
              id="launch-tagline"
              disabled={readOnly}
              placeholder="One-line summary shown on cards and below the title"
              {...aria}
              {...form.register('tagline')}
            />
          )}
        </Field>

        <Field
          id="launch-description"
          label="Overview paragraphs"
          hint="Separate paragraphs with a blank line."
          error={errors.descriptionText?.message}
        >
          {(aria) => (
            <Textarea
              id="launch-description"
              rows={5}
              disabled={readOnly}
              placeholder="Describe what makes this launch stand out..."
              {...aria}
              {...form.register('descriptionText')}
            />
          )}
        </Field>
      </Section>

      <Section title="Merchant, category & timing">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="launch-merchant" label="Merchant" required error={errors.merchantId?.message}>
            {(aria) => (
              <NativeSelect
                id="launch-merchant"
                disabled={readOnly}
                {...aria}
                {...form.register('merchantId')}
              >
                <option value="">Select a merchant…</option>
                {merchants.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>

          <Field
            id="launch-category"
            label="Category (optional)"
            error={errors.categoryId?.message}
          >
            {(aria) => (
              <NativeSelect
                id="launch-category"
                disabled={readOnly}
                {...aria}
                {...form.register('categoryId')}
              >
                <option value="">No category</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>

          <Field
            id="launch-stage"
            label="Launch stage"
            required
            error={errors.launchStage?.message}
          >
            {(aria) => (
              <NativeSelect
                id="launch-stage"
                disabled={readOnly}
                {...aria}
                {...form.register('launchStage')}
              >
                {LAUNCH_STAGES.map((stage) => (
                  <option key={stage} value={stage}>
                    {LAUNCH_STAGE_LABELS[stage]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>

          <Field
            id="launch-date"
            label="Launch date (optional)"
            error={errors.launchDate?.message}
          >
            {(aria) => (
              <Input
                id="launch-date"
                type="date"
                disabled={readOnly}
                {...aria}
                {...form.register('launchDate')}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section title="Pricing & outbound CTA">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="launch-price"
            label="Price (optional)"
            hint="Major units, e.g. 89.00. Pair with currency."
            error={errors.priceAmount?.message}
          >
            {(aria) => (
              <Input
                id="launch-price"
                inputMode="decimal"
                disabled={readOnly}
                placeholder="89.00"
                {...aria}
                {...form.register('priceAmount')}
              />
            )}
          </Field>

          <Field
            id="launch-currency"
            label="Currency (optional)"
            hint="3-letter ISO code, e.g. GBP, USD, EUR."
            error={errors.currency?.message}
          >
            {(aria) => (
              <Input
                id="launch-currency"
                maxLength={3}
                disabled={readOnly}
                placeholder="GBP"
                {...aria}
                {...form.register('currency')}
              />
            )}
          </Field>

          <Field
            id="launch-cta-url"
            label="Outbound CTA URL"
            required
            error={errors.ctaUrl?.message}
          >
            {(aria) => (
              <Input
                id="launch-cta-url"
                type="url"
                disabled={readOnly}
                placeholder="https://merchant.example.com/product"
                {...aria}
                {...form.register('ctaUrl')}
              />
            )}
          </Field>

          <Field
            id="launch-cta-label"
            label="CTA button label"
            required
            error={errors.ctaLabel?.message}
          >
            {(aria) => (
              <Input
                id="launch-cta-label"
                disabled={readOnly}
                placeholder="Explore launch"
                {...aria}
                {...form.register('ctaLabel')}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section title="Key features">
        <div className="space-y-4">
          {features.fields.map((field, index) => (
            <div
              key={field.id}
              className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_2fr_auto] sm:items-start"
            >
              <Field
                id={`feature-title-${index}`}
                label="Feature title"
                error={errors.keyFeatures?.[index]?.title?.message}
              >
                {(aria) => (
                  <Input
                    id={`feature-title-${index}`}
                    disabled={readOnly}
                    placeholder="e.g. 1-degree control"
                    {...aria}
                    {...form.register(`keyFeatures.${index}.title`)}
                  />
                )}
              </Field>
              <Field
                id={`feature-detail-${index}`}
                label="Detail"
                error={errors.keyFeatures?.[index]?.detail?.message}
              >
                {(aria) => (
                  <Input
                    id={`feature-detail-${index}`}
                    disabled={readOnly}
                    placeholder="Short explanation of the benefit"
                    {...aria}
                    {...form.register(`keyFeatures.${index}.detail`)}
                  />
                )}
              </Field>
              {!readOnly ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="mt-7"
                  aria-label={`Remove feature ${index + 1}`}
                  onClick={() => features.remove(index)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </div>
          ))}
          {!readOnly ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => features.append({ title: '', detail: '' })}
            >
              <Plus aria-hidden="true" className="me-1.5 size-4" />
              Add feature
            </Button>
          ) : null}
        </div>
      </Section>

      <Section title="Specifications">
        <div className="space-y-4">
          {specs.fields.map((field, index) => (
            <div
              key={field.id}
              className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start"
            >
              <Field
                id={`spec-label-${index}`}
                label="Label"
                error={errors.specs?.[index]?.label?.message}
              >
                {(aria) => (
                  <Input
                    id={`spec-label-${index}`}
                    disabled={readOnly}
                    placeholder="e.g. Weight"
                    {...aria}
                    {...form.register(`specs.${index}.label`)}
                  />
                )}
              </Field>
              <Field
                id={`spec-value-${index}`}
                label="Value"
                error={errors.specs?.[index]?.value?.message}
              >
                {(aria) => (
                  <Input
                    id={`spec-value-${index}`}
                    disabled={readOnly}
                    placeholder="e.g. 1.2 kg"
                    {...aria}
                    {...form.register(`specs.${index}.value`)}
                  />
                )}
              </Field>
              {!readOnly ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="mt-7"
                  aria-label={`Remove specification ${index + 1}`}
                  onClick={() => specs.remove(index)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </div>
          ))}
          {!readOnly ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => specs.append({ label: '', value: '' })}
            >
              <Plus aria-hidden="true" className="me-1.5 size-4" />
              Add specification
            </Button>
          ) : null}
        </div>
      </Section>

      <Section title="Images (hosted URLs)">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="launch-hero-url"
            label="Hero image URL"
            error={errors.heroImageUrl?.message}
          >
            {(aria) => (
              <Input
                id="launch-hero-url"
                type="url"
                disabled={readOnly}
                placeholder="https://cdn.example.com/hero.jpg"
                {...aria}
                {...form.register('heroImageUrl')}
              />
            )}
          </Field>

          <Field
            id="launch-hero-alt"
            label="Hero image alt text"
            error={errors.heroImageAlt?.message}
          >
            {(aria) => (
              <Input
                id="launch-hero-alt"
                disabled={readOnly}
                placeholder="Describe the hero product image"
                {...aria}
                {...form.register('heroImageAlt')}
              />
            )}
          </Field>
        </div>

        {heroImageUrl ? (
          <div className="overflow-hidden rounded-lg border bg-muted/30 p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Hero preview</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={heroImageUrl}
              alt={heroImageAlt || 'Hero image preview'}
              className="max-h-48 rounded-md object-contain"
            />
          </div>
        ) : null}

        <div className="space-y-3 pt-2">
          <p className="text-sm font-medium">Gallery images</p>
          {gallery.fields.map((field, index) => (
            <div
              key={field.id}
              className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[2fr_1fr_auto] sm:items-start"
            >
              <Field
                id={`gallery-url-${index}`}
                label="Image URL"
                error={errors.galleryImages?.[index]?.url?.message}
              >
                {(aria) => (
                  <Input
                    id={`gallery-url-${index}`}
                    type="url"
                    disabled={readOnly}
                    placeholder="https://cdn.example.com/angle-2.jpg"
                    {...aria}
                    {...form.register(`galleryImages.${index}.url`)}
                  />
                )}
              </Field>
              <Field
                id={`gallery-alt-${index}`}
                label="Alt text"
                error={errors.galleryImages?.[index]?.alt?.message}
              >
                {(aria) => (
                  <Input
                    id={`gallery-alt-${index}`}
                    disabled={readOnly}
                    placeholder="Alt text"
                    {...aria}
                    {...form.register(`galleryImages.${index}.alt`)}
                  />
                )}
              </Field>
              {!readOnly ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="mt-7"
                  aria-label={`Remove gallery image ${index + 1}`}
                  onClick={() => gallery.remove(index)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </div>
          ))}
          {!readOnly ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => gallery.append({ url: '', alt: '' })}
            >
              <Plus aria-hidden="true" className="me-1.5 size-4" />
              Add gallery image
            </Button>
          ) : null}
        </div>
      </Section>

      <Section title="Commercial disclosure & promotion">
        <Field
          id="launch-basis"
          label="Commercial basis"
          required
          error={errors.commercialBasis?.message}
        >
          {(aria) => (
            <NativeSelect
              id="launch-basis"
              disabled={readOnly}
              {...aria}
              {...form.register('commercialBasis')}
            >
              {LAUNCH_COMMERCIAL_BASES.map((basis) => (
                <option key={basis} value={basis}>
                  {BASIS_LABELS[basis]}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>

        <div className="space-y-3 pt-1">
          <label className="flex items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              disabled={readOnly}
              className="size-4 rounded border-input"
              {...form.register('featured')}
            />
            <span>Feature on homepage (“New Product Launches” showcase)</span>
          </label>

          <label className="flex items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              disabled={readOnly}
              className="size-4 rounded border-input"
              {...form.register('promoteInBanner')}
            />
            <span>Promote in site announcement bar</span>
          </label>
        </div>
      </Section>

      {!readOnly ? (
        <div className="flex items-center justify-end gap-3 border-t pt-4">
          <Button type="submit" disabled={submitting || isRefreshing}>
            {submitting
              ? 'Saving…'
              : mode === 'create'
                ? 'Create draft launch'
                : 'Save changes'}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
