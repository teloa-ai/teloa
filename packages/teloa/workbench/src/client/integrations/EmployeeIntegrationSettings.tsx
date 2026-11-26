import { useEffect, useRef, useState } from 'react'
import { writeClipboard } from '../conversation/primitives/clipboard.ts'
import { useI18n } from '../i18n/provider.tsx'
import type { EmployeeIntegrationApi, IntegrationIssue } from './employee-integration-api.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import css from './EmployeeIntegrationSettings.module.css'

const copy = (locale: string, cn: string, tw: string, en: string) =>
  locale === 'zh-CN' ? cn : locale.startsWith('zh') ? tw : en
export const employeeIntegrationSettingsTitle = (locale: string) =>
  copy(locale, '员工对外调用', '員工對外呼叫', 'Employee integrations')
export function EmployeeIntegrationSettings({ api }: { api: EmployeeIntegrationApi }) {
  const [extraEmployees, setExtraEmployees] = useState<string[]>([]),
    [delivery, setDelivery] = useState<'direct' | 'owner'>('direct')
  const { locale } = useI18n(),
    c = (cn: string, tw: string, en: string) => copy(locale, cn, tw, en)
  const [directory, setDirectory] = useState<Awaited<ReturnType<typeof api.list>>>(),
    [error, setError] = useState<string>(),
    [busy, setBusy] = useState(false)
  const [employeeId, setEmployeeId] = useState(''),
    [name, setName] = useState(''),
    [execute, setExecute] = useState(false),
    [cancel, setCancel] = useState(false),
    [concurrent, setConcurrent] = useState(1),
    [days, setDays] = useState(30),
    [webhook, setWebhook] = useState('')
  const [issue, setIssue] = useState<IntegrationIssue>(),
    [confirm, setConfirm] = useState<{ id: string; kind: 'rotate' | 'revoke' }>(),
    [deliveryId, setDeliveryId] = useState<string>(),
    [deliveries, setDeliveries] = useState<Awaited<ReturnType<typeof api.deliveries>>>(),
    [copyStatus, setCopyStatus] = useState<{
      label: string
      state: 'copied' | 'failed' | 'visible'
    }>()
  const [deliveryRevision, setDeliveryRevision] = useState(0),
    [deliveryError, setDeliveryError] = useState(false)
  const alive = useRef(true),
    pending = useRef(false),
    generation = useRef(0),
    copyAttempt = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      generation.current++
    }
  }, [api])
  const refresh = async () => {
    const current = ++generation.current
    const value = await api.list()
    if (alive.current && current === generation.current) {
      setDirectory(value)
      setEmployeeId((id) =>
        value.employees.some((role) => role.id === id && role.active)
          ? id
          : (value.employees.find((e) => e.active)?.id ?? ''),
      )
    }
  }
  useEffect(() => {
    void refresh().catch(() =>
      setError(
        c('暂时无法读取，请重试。', '暫時無法讀取，請重試。', 'Unable to load. Please retry.'),
      ),
    )
  }, [api, locale])
  useEffect(() => {
    setDeliveries(undefined)
    setDeliveryError(false)
    if (!deliveryId) return
    let live = true
    void api.deliveries(deliveryId).then(
      (rows) => {
        if (live) setDeliveries(rows)
      },
      () => {
        if (live) setDeliveryError(true)
      },
    )
    return () => {
      live = false
    }
  }, [api, deliveryId, busy, deliveryRevision])
  const role = directory?.employees.find((row) => row.id === employeeId && row.active)
  const selected =
    directory?.employees.filter(
      (e) => e.active && (e.id === employeeId || extraEmployees.includes(e.id)),
    ) ?? []
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(undefined)
    try {
      await operation()
      if (alive.current) await refresh()
    } catch (cause) {
      if (alive.current)
        setError(
          cause instanceof Error && cause.message === 'caller_employee_changed'
            ? c(
                '员工版本已变化，请重新核对。',
                '員工版本已變動，請重新核對。',
                'Review the current employee version.',
              )
            : c(
                '请刷新核对结果。未取得的一次性密钥可以轮换。',
                '請重新整理以核對結果。未取得的一次性密鑰可以輪替。',
                'Refresh to check the outcome. Rotate a key if its one-time value was lost.',
              ),
        )
    } finally {
      pending.current = false
      if (alive.current) setBusy(false)
    }
  }
  const receive = (value: IntegrationIssue) => {
    if (alive.current) {
      copyAttempt.current++
      setCopyStatus(undefined)
      if (value.apiKey) setIssue(value)
      else
        setError(
          c(
            '凭据已创建。如未收到一次性密钥，请轮换。',
            '憑據已建立。如未收到一次性密鑰，請輪替。',
            'The integration exists. Rotate the key if you did not receive it.',
          ),
        )
    }
  }
  const copyCredential = async (label: string, value: string) => {
    const attempt = ++copyAttempt.current
    setCopyStatus(undefined)
    const accepted = await writeClipboard(value)
    if (alive.current && attempt === copyAttempt.current)
      setCopyStatus({ label, state: accepted ? 'copied' : 'failed' })
  }
  return (
    <section className={css.page} aria-label={employeeIntegrationSettingsTitle(locale)}>
      <h2>{employeeIntegrationSettingsTitle(locale)}</h2>
      <p>
        {c(
          '让业务系统通过 HTTP、SDK 或 MCP 调用你授权的员工。继续使用当前 BYOK、员工工具与业务审批。',
          '讓業務系統透過 HTTP、SDK 或 MCP 呼叫你授權的員工，沿用現有 BYOK、員工工具及業務審批。',
          'Let business systems call authorized employees through HTTP, the SDK or MCP, using existing BYOK and employee permissions.',
        )}
      </p>
      <details>
        <summary>{c('接口与接入方式', '介面與接入方式', 'Endpoints and integration')}</summary>
        <p>
          HTTP / OpenAPI:{' '}
          <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
            /api/v1/openapi.json
          </a>
        </p>
        <p>
          MCP: <code>{location.origin}/mcp</code> · Streamable HTTP
        </p>
        <p>
          SDK: <code>@teloa/sdk</code>
        </p>
        <p>
          {c(
            '集成密钥放在业务系统服务端；不要粘贴到会话、前端代码或仓库。任务返回工作ID，按状态、固定成果版本或签名回调继续处理。',
            '集成密鑰應存放於業務系統伺服器；不要貼到會話、前端程式或儲存庫。工作以狀態、固定成果版本或簽名回呼繼續處理。',
            'Store the integration key on your business server. Do not paste it into chat, frontend code or a repository. Follow asynchronous work by ID, result version or signed callback.',
          )}
        </p>
      </details>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={() => void run(refresh)}>
        {c('刷新', '重新整理', 'Refresh')}
      </button>
      {!directory ? (
        <p role="status">{c('正在读取…', '正在讀取…', 'Loading…')}</p>
      ) : (
        <>
          <form
            className={css.form}
            onSubmit={(event) => {
              event.preventDefault()
              if (!role || busy) return
              void run(async () =>
                receive(
                  await api.create({
                    name: name.trim() || role.name + ' ' + c('集成', '集成', 'integration'),
                    employees: selected.map(({ id, versionId }) => ({ id, versionId })),
                    delivery,
                    permissions: [
                      'read',
                      ...(execute ? ['execute' as const] : []),
                      ...(cancel ? ['cancel' as const] : []),
                    ],
                    maxConcurrent: concurrent,
                    expiresInDays: days,
                    ...(webhook.trim() ? { webhookUrl: webhook.trim() } : {}),
                  }),
                ),
              )
            }}
          >
            <h3>{c('创建集成凭据', '建立集成憑據', 'Create integration key')}</h3>
            {!role && (
              <p>
                {c(
                  '先添加并启用一名职责完整的员工。',
                  '請先加入並啟用一位職責完整的員工。',
                  'Add and enable an employee with complete responsibilities first.',
                )}
              </p>
            )}
            <label>
              {c('员工', '員工', 'Employee')}
              <select
                aria-label={c('员工', '員工', 'Employee')}
                value={employeeId}
                disabled={busy}
                onChange={(event) => setEmployeeId(event.target.value)}
              >
                {directory.employees
                  .filter((e) => e.active)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name} · {row.teamName}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {c('名称（可选）', '名稱（可選）', 'Name (optional)')}
              <input
                value={name}
                maxLength={80}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              {c('业务范围', '業務範圍', 'Business scope')}
              <output>{role?.teamName ?? '—'}</output>
            </label>
            {directory.employees.some((e) => e.active && e.id !== employeeId) && (
              <details>
                <summary>{c('授权更多员工', '授權更多員工', 'Grant more employees')}</summary>
                {directory.employees
                  .filter((e) => e.active && e.id !== employeeId)
                  .map((e) => (
                    <label className={css.check} key={e.id}>
                      <input
                        type="checkbox"
                        checked={extraEmployees.includes(e.id)}
                        disabled={busy}
                        onChange={(event) =>
                          setExtraEmployees((ids) =>
                            event.target.checked ? [...ids, e.id] : ids.filter((id) => id !== e.id),
                          )
                        }
                      />
                      {e.name} · {e.teamName}
                    </label>
                  ))}
              </details>
            )}
            <label>
              {c('成果交付', '成果交付', 'Result delivery')}
              <select
                aria-label={c('成果交付', '成果交付', 'Result delivery')}
                value={delivery}
                disabled={busy}
                onChange={(e) => setDelivery(e.target.value === 'owner' ? 'owner' : 'direct')}
              >
                <option value="direct">{c('直接交付', '直接交付', 'Deliver directly')}</option>
                <option value="owner">{c('由你验收', '由你驗收', 'Review before delivery')}</option>
              </select>
            </label>
            <p>
              {c(
                '可读取此集成获准的员工，以及由此集成创建的工作与成果。',
                '可讀取此集成獲准的員工，以及由此集成建立的工作與成果。',
                'Can read the granted employee and work/results created by this integration.',
              )}
            </p>
            <label className={css.check}>
              <input
                type="checkbox"
                checked={execute}
                disabled={busy}
                onChange={(event) => setExecute(event.target.checked)}
              />
              {c(
                '允许发起和继续员工工作（消耗本人模型额度）',
                '允許發起及繼續員工工作（使用本人模型額度）',
                'Allow starting and continuing work (uses your model credits)',
              )}
            </label>
            <label className={css.check}>
              <input
                type="checkbox"
                checked={cancel}
                disabled={busy}
                onChange={(event) => setCancel(event.target.checked)}
              />
              {c(
                '允许请求停止此集成的工作',
                '允許請求停止此集成的工作',
                'Allow cancellation requests for this integration’s work',
              )}
            </label>
            <div className={css.row}>
              <label>
                {c('同时工作数', '同時工作數', 'Concurrent work')}
                <select
                  aria-label={c('同时工作数', '同時工作數', 'Concurrent work')}
                  value={concurrent}
                  disabled={busy}
                  onChange={(e) => setConcurrent(Number(e.target.value))}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {c('有效天数', '有效日數', 'Valid for (days)')}
                <select
                  aria-label={c('有效天数', '有效日數', 'Valid for (days)')}
                  value={days}
                  disabled={busy}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  {[7, 30, 90].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              {c('结果回调地址（可选）', '結果回呼網址（可選）', 'Webhook URL (optional)')}
              <input
                type="url"
                value={webhook}
                disabled={busy}
                placeholder="https://…"
                onChange={(event) => setWebhook(event.target.value)}
              />
            </label>
            <p>
              {c(
                '回调只发送工作状态和成果版本。创建后固定地址；修改需重新授权。员工配置变化后，旧凭据不能发起新一轮工作。',
                '回呼只發送工作狀態與成果版本。建立後固定網址；修改須重新授權。員工設定改變後，舊憑據不能發起新一輪工作。',
                'Callbacks contain work state and result version. Changing the endpoint or employee configuration requires a new grant.',
              )}
            </p>
            <button type="submit" className={css.primary} disabled={busy || !role}>
              {c('创建凭据', '建立憑據', 'Create key')}
            </button>
          </form>
          <div className={css.list}>
            {directory.items.map((item) => {
              const active = !item.revokedAt && Date.parse(item.expiresAt) > Date.now()
              return (
                <article key={item.id}>
                  <h3>{item.name}</h3>
                  <p>
                    {item.employees
                      .map((e) => e.name + ' · ' + e.teamName + ' · ' + e.version)
                      .join(' / ')}{' '}
                    ·{' '}
                    {item.delivery === 'owner'
                      ? c('由你验收', '由你驗收', 'Review before delivery')
                      : c('直接交付', '直接交付', 'Deliver directly')}
                  </p>
                  <p>
                    {active
                      ? c('有效至', '有效至', 'Valid until') +
                        ' ' +
                        new Date(item.expiresAt).toLocaleString(locale)
                      : c('已失效', '已失效', 'Inactive')}
                    {active && item.employees.some((e) => !e.active)
                      ? ' · ' +
                        c(
                          '配置已变化，需重新授权',
                          '設定已改變，須重新授權',
                          'Configuration changed; create a new grant',
                        )
                      : ''}
                  </p>
                  <div className={css.actions}>
                    {active && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirm({ id: item.id, kind: 'rotate' })}
                        >
                          {c('轮换密钥', '輪換密鑰', 'Rotate key')}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirm({ id: item.id, kind: 'revoke' })}
                        >
                          {c('撤销', '撤銷', 'Revoke')}
                        </button>
                      </>
                    )}
                    {item.webhookUrl && (
                      <button type="button" onClick={() => setDeliveryId(item.id)}>
                        {c('投递记录', '投遞紀錄', 'Deliveries')}
                      </button>
                    )}
                  </div>
                  {confirm?.id === item.id && (
                    <div>
                      <p>
                        {confirm.kind === 'rotate'
                          ? c(
                              '轮换后旧密钥立即失效，已有工作仍保留。',
                              '輪換後舊密鑰立即失效，現有工作仍會保留。',
                              'The old key stops working immediately; existing work is retained.',
                            )
                          : c(
                              '撤销将阻止新请求、未派发队列与后续回调。已经执行的工作请在工作台停止。',
                              '撤銷會阻止新請求、未派發佇列及後續回呼。已執行的工作請在工作台停止。',
                              'Revoking stops new requests, queued dispatch and future callbacks. Stop accepted work separately in the workbench.',
                            )}
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            if (confirm.kind === 'rotate')
                              receive(await api.rotate(item.id, item.revision))
                            else await api.revoke(item.id, item.revision)
                            setConfirm(undefined)
                          })
                        }
                      >
                        {confirm.kind === 'rotate'
                          ? c('确认轮换', '確認輪換', 'Confirm rotation')
                          : c('确认撤销', '確認撤銷', 'Confirm revocation')}
                      </button>
                      <button type="button" onClick={() => setConfirm(undefined)}>
                        {c('取消', '取消', 'Cancel')}
                      </button>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </>
      )}
      {issue && (
        <ContextDrawer
          open
          title={c('保存集成密钥', '儲存集成密鑰', 'Save integration key')}
          close={() => {
            copyAttempt.current++
            setIssue(undefined)
            setCopyStatus(undefined)
          }}
        >
          <div className={css.secret}>
            <p>
              {c(
                '只显示这一次。请保存到业务系统的密钥管理器；关闭后无法再次查看，丢失可轮换。',
                '只顯示這一次。請儲存到業務系統的密鑰管理器；關閉後無法再次檢視，遺失可輪換。',
                'Shown once. Save it in your business system’s secret manager. After closing, rotate the key if needed.',
              )}
            </p>
            {[
              { label: 'API Key', value: issue.apiKey },
              {
                label: c('回调签名密钥', '回呼簽名密鑰', 'Webhook signing secret'),
                value: issue.signingSecret,
              },
            ].map(
              ({ label, value }) =>
                value && (
                  <div key={label}>
                    <label>
                      {label}
                      <input
                        type={
                          copyStatus?.label === label && copyStatus.state === 'visible'
                            ? 'text'
                            : 'password'
                        }
                        readOnly
                        autoComplete="off"
                        value={value}
                        onFocus={(event) => {
                          if (event.currentTarget.type === 'text') event.currentTarget.select()
                        }}
                      />
                    </label>
                    <button type="button" onClick={() => void copyCredential(label, value)}>
                      {c('复制', '複製', 'Copy')} {label}
                    </button>
                    {copyStatus?.label === label && copyStatus.state !== 'copied' && (
                      <>
                        <p role="alert">
                          {c(
                            '复制失败，请手动选择并保存。',
                            '複製失敗，請手動選取並儲存。',
                            'Copy failed. Select and save the value manually.',
                          )}
                        </p>
                        <button
                          type="button"
                          aria-pressed={copyStatus.state === 'visible'}
                          onClick={() =>
                            setCopyStatus({
                              label,
                              state: copyStatus.state === 'visible' ? 'failed' : 'visible',
                            })
                          }
                        >
                          {copyStatus.state === 'visible'
                            ? c('隐藏', '隱藏', 'Hide')
                            : c('显示', '顯示', 'Show')}{' '}
                          {label}
                        </button>
                      </>
                    )}
                  </div>
                ),
            )}
            {copyStatus?.state === 'copied' && (
              <p role="status">{c('已复制', '已複製', 'Copied')}</p>
            )}
          </div>
        </ContextDrawer>
      )}
      {deliveryId && (
        <ContextDrawer
          open
          title={c('回调投递', '回呼投遞', 'Webhook deliveries')}
          close={() => setDeliveryId(undefined)}
        >
          <div className={css.secret}>
            <button type="button" onClick={() => setDeliveryRevision((value) => value + 1)}>
              {c('刷新', '重新整理', 'Refresh')}
            </button>
            {deliveryError ? (
              <p role="alert">
                {c(
                  '暂时无法读取投递记录，请重试。',
                  '暫時無法讀取投遞紀錄，請重試。',
                  'Unable to load deliveries. Please retry.',
                )}
              </p>
            ) : deliveries ? (
              deliveries.length ? (
                deliveries.map((row) => (
                  <article key={row.eventId}>
                    <p>
                      {new Date(row.updatedAt).toLocaleString(locale)} ·{' '}
                      {row.state === 'delivered'
                        ? c('已送达', '已送達', 'Delivered')
                        : row.state === 'failed'
                          ? c('投递失败', '投遞失敗', 'Failed')
                          : row.state === 'cancelled'
                            ? c('已取消', '已取消', 'Cancelled')
                            : c('等待重试', '等候重試', 'Pending retry')}
                    </p>
                    <p>
                      {c('已尝试', '已嘗試', 'Attempts')} {row.attempts}
                      {row.lastStatus ? ' · HTTP ' + row.lastStatus : ''}
                    </p>
                    {row.state === 'failed' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await api.retry(deliveryId, row.eventId)
                          })
                        }
                      >
                        {c('重新投递', '重新投遞', 'Retry delivery')}
                      </button>
                    )}
                  </article>
                ))
              ) : (
                <p>{c('还没有投递记录。', '尚未有投遞紀錄。', 'No deliveries yet.')}</p>
              )
            ) : (
              <p role="status">{c('正在读取…', '正在讀取…', 'Loading…')}</p>
            )}
          </div>
        </ContextDrawer>
      )}
    </section>
  )
}
