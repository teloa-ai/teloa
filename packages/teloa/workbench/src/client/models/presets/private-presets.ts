import type { AssistantMode } from '@teloa/protocol'
import type { ProductLocale } from '../../i18n/locale.ts'
import { markdownLabels } from '../../conversation/markdown-labels.ts'
import { en, zh, type PresetTranslate } from './locales.ts'

const languages = ['zh-Hant', 'ja', 'ko', 'vi', 'es', 'fr', 'de', 'pt'] as const
const labels = {
  nav: [
    'Agent 預設',
    'Agent プリセット',
    'Agent 프리셋',
    'Cấu hình Agent',
    'Perfiles de Agent',
    'Profils d’Agent',
    'Agent-Profile',
    'Perfis de Agent',
  ],
  seatHint: [
    '選擇新對話的 Agent 預設',
    '新しい会話のプリセットを選択',
    '새 대화의 프리셋 선택',
    'Chọn cấu hình cho cuộc trò chuyện mới',
    'Elegir un perfil para la conversación nueva',
    'Choisir un profil pour la nouvelle conversation',
    'Profil für das neue Gespräch wählen',
    'Escolher um perfil para a nova conversa',
  ],
  headerHint: [
    '開始對話時選定的 Agent 預設',
    '開始時に選んだプリセット',
    '대화를 시작할 때 선택한 프리셋',
    'Cấu hình khi bắt đầu cuộc trò chuyện',
    'Perfil elegido al comenzar',
    'Profil choisi au début de la conversation',
    'Beim Gesprächsstart gewähltes Profil',
    'Perfil escolhido ao iniciar a conversa',
  ],
  presetStandardName: [
    '標準模式',
    '標準モード',
    '표준 모드',
    'Chế độ tiêu chuẩn',
    'Modo estándar',
    'Mode standard',
    'Standardmodus',
    'Modo padrão',
  ],
  presetCordisName: [
    '創造模式',
    'クリエイターモード',
    '크리에이터 모드',
    'Chế độ sáng tạo',
    'Modo creador',
    'Mode création',
    'Erstellungsmodus',
    'Modo de criação',
  ],
  presetCordisDescription: [
    '使用對話製作外掛和預設。',
    '会話からプラグインやプリセットを作成します。',
    '대화로 플러그인과 프리셋을 만듭니다.',
    'Tạo tiện ích và cấu hình qua hội thoại.',
    'Crear complementos y perfiles mediante una conversación.',
    'Créer des extensions et des profils par conversation.',
    'Erweiterungen und Profile im Gespräch erstellen.',
    'Criar extensões e perfis por meio de uma conversa.',
  ],
  privateStandardDescription: [
    '分析資料、使用工具並交付工作成果。',
    '資料を分析し、ツールを使って成果をまとめます。',
    '자료를 분석하고 도구를 사용해 결과를 전달합니다.',
    'Phân tích tài liệu, sử dụng công cụ và bàn giao kết quả.',
    'Analizar materiales, usar herramientas y entregar resultados.',
    'Analyser les documents, utiliser les outils et livrer les résultats.',
    'Unterlagen auswerten, Werkzeuge nutzen und Ergebnisse liefern.',
    'Analisar materiais, usar ferramentas e entregar resultados.',
  ],
  modeChanged: [
    '對話模式已變更，請核對後再傳送。',
    '会話モードが変わりました。確認してから送信してください。',
    '대화 모드가 변경되었습니다. 확인 후 전송하세요.',
    'Chế độ đã thay đổi. Hãy kiểm tra trước khi gửi.',
    'El modo ha cambiado. Revísalo antes de enviar.',
    'Le mode a changé. Vérifiez-le avant l’envoi.',
    'Der Modus wurde geändert. Bitte vor dem Senden prüfen.',
    'O modo mudou. Verifique antes de enviar.',
  ],
  modeLocked: [
    '對話開始後已鎖定模式。',
    '会話の開始後はモードが固定されます。',
    '대화를 시작하면 모드가 고정됩니다.',
    'Chế độ được cố định sau khi bắt đầu trò chuyện.',
    'El modo queda fijado al iniciar la conversación.',
    'Le mode est fixé au début de la conversation.',
    'Nach Gesprächsbeginn ist der Modus festgelegt.',
    'O modo é fixado ao iniciar a conversa.',
  ],
} as const
type PrivatePresetKey =
  Parameters<PresetTranslate>[0] | 'privateStandardDescription' | 'modeChanged' | 'modeLocked'
type PrivatePresetTranslate = (
  key: PrivatePresetKey,
  params?: Readonly<Record<string, string>>,
) => string
export function presetCopy(locale: ProductLocale): PrivatePresetTranslate {
  const lang = locale === 'zh-TW' || locale === 'zh-HK' ? 'zh-Hant' : locale
  const index = languages.findIndex((value) => value === lang)
  const chinese = lang.startsWith('zh')
  const toolbar = markdownLabels[chinese ? 'zh' : 'en'].code.toolbarLabels
  const dictionary: Record<PrivatePresetKey, string> = {
    ...(chinese ? zh : en),
    'codeBlock.title': toolbar.codeLabel,
    'codeBlock.wrap': toolbar.wrapLabel,
    'codeBlock.unwrap': toolbar.unwrapLabel,
    privateStandardDescription: chinese
      ? '分析资料、使用工具并交付工作成果。'
      : 'Analyze materials, use tools, and deliver results.',
    modeChanged: chinese
      ? '对话模式已变更，请核对后再发送。'
      : 'The conversation mode changed. Check it before sending.',
    modeLocked: chinese
      ? '对话开始后已锁定模式。'
      : 'The mode is fixed once the conversation starts.',
  }
  return (key, params) => {
    const text =
      (index >= 0 && key in labels ? labels[key as keyof typeof labels][index] : undefined) ??
      dictionary[key]
    return text.replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)
  }
}
export function privatePresetRows(t: PrivatePresetTranslate, creator: boolean) {
  return [
    {
      id: 'teloa-standard',
      origin: 'builtin' as const,
      name: t('presetStandardName'),
      description: t('privateStandardDescription'),
    },
    ...(creator ? [{ id: 'cordis', origin: 'builtin' as const }] : []),
  ]
}
export const presetId = (mode: AssistantMode) => (mode === 'creator' ? 'cordis' : 'teloa-standard')
