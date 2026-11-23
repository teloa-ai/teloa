import type { ModelPrice } from '@teloa/protocol'
import { useI18n } from './i18n/provider.tsx'
export function ModelPriceFields({
  price,
  change,
}: {
  price: ModelPrice | null
  change: (value: ModelPrice | null) => void
}) {
  const { t } = useI18n()
  return (
    <fieldset>
      <legend>{t('quota.tariff')}</legend>
      <label>
        <input
          type="checkbox"
          checked={!!price}
          onChange={(e) =>
            change(
              e.target.checked
                ? {
                    currency: 'USD',
                    inputMicrosPerMillion: Number.NaN,
                    outputMicrosPerMillion: Number.NaN,
                  }
                : null,
            )
          }
        />
        {t('quota.setTariff')}
      </label>
      {price && (
        <>
          <label>
            {t('quota.currency')}
            <input
              required
              maxLength={3}
              pattern="[A-Z]{3}"
              value={price.currency}
              onChange={(e) => change({ ...price, currency: e.target.value.toUpperCase() })}
            />
          </label>
          {(['inputMicrosPerMillion', 'outputMicrosPerMillion'] as const).map((key) => (
            <label key={key}>
              {t(key === 'inputMicrosPerMillion' ? 'quota.inputPrice' : 'quota.outputPrice')}
              <input
                required
                type="number"
                min={0}
                max={1000000}
                step={0.000001}
                value={Number.isFinite(price[key]) ? price[key] / 1_000_000 : ''}
                onChange={(e) =>
                  change({ ...price, [key]: Math.round(e.currentTarget.valueAsNumber * 1_000_000) })
                }
              />
            </label>
          ))}
        </>
      )}
    </fieldset>
  )
}
