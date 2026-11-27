import type { MainLocale } from '../../i18n/locale.ts'

type Example = readonly [string, string]
interface CreatorGuide {
  sectionIntro: string
  setDefault: string
  inUse: string
  intro: string
  headings: readonly [string, string, string]
  drafts: string
  review: string
  employeeAccess: string
  exampleLabel: string
  examples: readonly [Example, Example, Example]
}

const guides: Record<MainLocale, CreatorGuide> = {
  'zh-CN': {
    sectionIntro: '选择新建私人助手主聊的默认模式。',
    setDefault: '设为新主聊默认',
    inUse: '新主聊默认',
    intro: '在新的私人助手主聊中选择创造模式，告诉助手你想起草什么扩展。',
    headings: ['可以起草什么', '谁可以使用', '如何启用扩展'],
    drafts: '可以起草工具、界面方案或预设。请说明要解决的问题、所需文件和怎样检验结果。',
    review:
      '助手可以起草扩展和验证步骤。你审阅草稿、核对目标环境和所需权限后，分别确认安装和启用。',
    employeeAccess: '创造模式仅供你的私人助手使用。团队员工可以使用已授权给自己的扩展。',
    exampleLabel: '示例任务',
    examples: [
      ['设计界面', '起草一个项目笔记页面，给我看页面草图，并列出接入侧栏需要哪些条件。'],
      ['起草工具', '起草一个汇总测试报告的工具，用虚构报告说明预期结果，列出需要读取的文件。'],
      ['起草预设', '写一份代码审查预设草稿，让助手指出文件和行号，并在修改前询问我。'],
    ],
  },
  'zh-Hant': {
    sectionIntro: '選擇新私人助手主對話的預設模式。',
    setDefault: '設為新主對話預設',
    inUse: '新主對話預設',
    intro: '在新的私人助手主對話中選擇創造模式，告訴助手你想起草什麼擴充功能。',
    headings: ['可以起草什麼', '誰可以使用', '如何啟用擴充功能'],
    drafts: '可以起草工具、介面方案或預設。請說明要解決的問題、所需檔案與驗證方式。',
    review:
      '助手可以起草擴充功能和驗證步驟。你審閱草稿、核對執行環境及所需權限後，分別確認安裝和啟用。',
    employeeAccess: '只有你的私人助手能使用創造模式。團隊員工可以使用已授權給自己的擴充功能。',
    exampleLabel: '範例任務',
    examples: [
      ['設計介面', '起草一個專案筆記頁面，展示草圖，並列出接入側邊欄需要的條件。'],
      ['起草工具', '起草一個彙整測試報告的工具，用虛構報告說明預期結果，列出要讀取的檔案。'],
      ['起草預設', '寫一份程式碼審查預設草稿，指出檔案和行號，並在修改前詢問我。'],
    ],
  },
  en: {
    sectionIntro: 'Choose the default mode for new main chats with your private assistant.',
    setDefault: 'Set as default for new chats',
    inUse: 'Default for new chats',
    intro:
      'Choose Creator mode in a new main chat with your private assistant to draft an extension.',
    headings: ['What you can draft', 'Who can use it', 'Activating an extension'],
    drafts:
      'Ask for a tool, a design for a view, or a preset draft. Describe the problem, the files it needs and how to check the result.',
    review:
      'Your assistant can draft the extension and its checks. Review the draft, target environment and permissions, then confirm installation and activation separately.',
    employeeAccess:
      'Only your private assistant can use Creator mode. Team employees use the extensions you authorize for them.',
    exampleLabel: 'Example task',
    examples: [
      [
        'Design a view',
        'Sketch a project notes page and list what the sidebar would need to display it.',
      ],
      [
        'Draft a tool',
        'Draft a tool that summarizes test reports. Show its expected output for a fictional report and list the files it needs to read.',
      ],
      [
        'Draft a preset',
        'Draft a code review preset that cites files and line numbers and asks me before editing.',
      ],
    ],
  },
  ja: {
    sectionIntro: '個人アシスタントとの新しいメインチャットの既定モードを選びます。',
    setDefault: '新しいチャットの既定にする',
    inUse: '新しいチャットの既定',
    intro:
      '個人アシスタントとの新しいメインチャットでクリエイターモードを選び、作成したい拡張機能を伝えます。',
    headings: ['下書きできるもの', '利用できる人', '拡張機能の有効化'],
    drafts:
      'ツール、画面設計、プリセットの下書きを依頼できます。目的、必要なファイル、結果の確認方法を伝えます。',
    review:
      'アシスタントが拡張機能と検証手順の下書きを作成します。下書き、対象環境、必要な権限を確認してから、インストールと有効化をそれぞれ承認します。',
    employeeAccess:
      'クリエイターモードを使えるのは個人アシスタントだけです。チームの従業員は自分に許可された拡張機能を使えます。',
    exampleLabel: 'タスクの例',
    examples: [
      [
        '画面を設計する',
        'プロジェクトノート画面の下書きと、サイドバーに表示するための条件をまとめてください。',
      ],
      [
        'ツールを下書きする',
        'テストレポートを要約するツールを下書きし、架空のレポートで出力例と読み取るファイルを示してください。',
      ],
      [
        'プリセットを下書きする',
        'ファイル名と行番号を示し、変更前に私に確認するコードレビュープリセットを下書きしてください。',
      ],
    ],
  },
  ko: {
    sectionIntro: '개인 어시스턴트와 새로 시작하는 기본 대화에 사용할 모드를 선택하세요.',
    setDefault: '새 대화의 기본값으로 설정',
    inUse: '새 대화 기본값',
    intro:
      '개인 어시스턴트와 새 기본 대화를 열고 크리에이터 모드를 선택한 뒤 어떤 확장 기능을 만들고 싶은지 설명하세요.',
    headings: ['작성할 수 있는 초안', '사용 대상', '확장 기능 활성화'],
    drafts:
      '도구, 화면 설계, 프리셋의 초안을 요청할 수 있습니다. 목적과 필요한 파일, 결과를 확인하는 방법을 설명하세요.',
    review:
      '어시스턴트가 확장 기능과 검증 절차의 초안을 작성합니다. 초안, 대상 환경, 필요한 권한을 검토하고 설치와 활성화를 각각 확인하세요.',
    employeeAccess:
      '크리에이터 모드는 개인 어시스턴트만 사용할 수 있습니다. 팀 직원은 자신에게 허가된 확장 기능을 사용합니다.',
    exampleLabel: '작업 예시',
    examples: [
      [
        '화면 설계',
        '프로젝트 노트 화면을 스케치하고 사이드바에 표시하는 데 필요한 조건을 정리해 줘.',
      ],
      [
        '도구 초안',
        '테스트 보고서를 요약하는 도구의 초안을 만들고 가상 보고서의 예상 결과와 읽을 파일을 보여 줘.',
      ],
      [
        '프리셋 초안',
        '파일과 줄 번호를 알려 주고 수정 전에 나에게 묻는 코드 검토 프리셋의 초안을 작성해 줘.',
      ],
    ],
  },
  vi: {
    sectionIntro: 'Chọn chế độ mặc định cho cuộc trò chuyện chính mới với trợ lý riêng.',
    setDefault: 'Đặt mặc định cho cuộc trò chuyện mới',
    inUse: 'Mặc định cho cuộc trò chuyện mới',
    intro:
      'Chọn chế độ sáng tạo trong cuộc trò chuyện chính mới với trợ lý riêng để soạn một tiện ích.',
    headings: ['Nội dung có thể soạn', 'Ai có thể sử dụng', 'Kích hoạt tiện ích'],
    drafts:
      'Bạn có thể yêu cầu bản nháp công cụ, thiết kế giao diện hoặc cấu hình. Hãy nêu mục tiêu, tệp cần đọc và cách kiểm tra kết quả.',
    review:
      'Trợ lý có thể soạn tiện ích và các bước kiểm tra. Hãy xem bản nháp, môi trường đích và các quyền cần thiết, rồi xác nhận riêng việc cài đặt và kích hoạt.',
    employeeAccess:
      'Chỉ trợ lý riêng của bạn được dùng chế độ sáng tạo. Nhân viên trong nhóm dùng những tiện ích bạn đã cấp quyền cho họ.',
    exampleLabel: 'Tác vụ mẫu',
    examples: [
      [
        'Thiết kế giao diện',
        'Phác thảo trang ghi chú dự án và liệt kê điều kiện để hiển thị trang trong thanh bên.',
      ],
      [
        'Soạn công cụ',
        'Soạn công cụ tóm tắt báo cáo kiểm thử, minh họa kết quả bằng báo cáo giả định và liệt kê các tệp cần đọc.',
      ],
      [
        'Soạn cấu hình',
        'Soạn cấu hình rà soát mã để chỉ rõ tệp, số dòng và hỏi tôi trước khi sửa.',
      ],
    ],
  },
  es: {
    sectionIntro:
      'Elige el modo predeterminado de los nuevos chats principales con tu asistente privado.',
    setDefault: 'Usar por defecto en nuevos chats',
    inUse: 'Predeterminado en nuevos chats',
    intro:
      'Abre un nuevo chat principal con tu asistente privado y elige el modo creador para preparar una extensión.',
    headings: ['Qué puedes preparar', 'Quién puede usarlo', 'Activar la extensión'],
    drafts:
      'Pide un borrador de herramienta, de interfaz o de perfil. Indica el objetivo, los archivos necesarios y cómo comprobar el resultado.',
    review:
      'Tu asistente puede preparar un borrador y los pasos de verificación. Revisa el borrador, el entorno y los permisos. Confirma por separado la instalación y la activación.',
    employeeAccess:
      'Solo tu asistente privado puede usar el modo creador. Los empleados del equipo usan las extensiones que les autorizas.',
    exampleLabel: 'Ejemplo de tarea',
    examples: [
      [
        'Diseñar una vista',
        'Esboza una página de notas del proyecto e indica qué necesita la barra lateral para mostrarla.',
      ],
      [
        'Preparar una herramienta',
        'Diseña una herramienta que resuma informes de pruebas. Muestra el resultado con un informe ficticio y enumera los archivos que debe leer.',
      ],
      [
        'Preparar un perfil',
        'Prepara un perfil de revisión de código que cite archivos y líneas y me pregunte antes de editar.',
      ],
    ],
  },
  fr: {
    sectionIntro:
      'Choisissez le mode par défaut des nouvelles discussions principales avec votre assistant privé.',
    setDefault: 'Utiliser par défaut pour les nouvelles discussions',
    inUse: 'Par défaut pour les nouvelles discussions',
    intro:
      'Ouvrez une nouvelle discussion principale avec votre assistant privé et choisissez le mode création pour préparer une extension.',
    headings: ['Ce que vous pouvez préparer', 'Qui peut l’utiliser', 'Activation de l’extension'],
    drafts:
      'Demandez une ébauche d’outil, de vue ou de profil. Précisez l’objectif, les fichiers nécessaires et la manière de vérifier le résultat.',
    review:
      'Votre assistant peut préparer une ébauche et les étapes de vérification. Examinez le contenu, l’environnement cible et les permissions, puis confirmez séparément l’installation et l’activation.',
    employeeAccess:
      'Seul votre assistant privé peut utiliser le mode création. Les employés de l’équipe utilisent les extensions que vous leur avez autorisées.',
    exampleLabel: 'Exemple de tâche',
    examples: [
      [
        'Concevoir une vue',
        'Esquisse une page de notes du projet et indique ce que la barre latérale doit prendre en charge pour l’afficher.',
      ],
      [
        'Préparer un outil',
        'Prépare un outil de synthèse des rapports de test. Illustre le résultat avec un rapport fictif et indique les fichiers à lire.',
      ],
      [
        'Préparer un profil',
        'Prépare un profil de revue de code qui cite les fichiers et les lignes et me consulte avant toute modification.',
      ],
    ],
  },
  de: {
    sectionIntro: 'Wähle den Standardmodus für neue Hauptchats mit deinem privaten Assistenten.',
    setDefault: 'Als Standard für neue Chats festlegen',
    inUse: 'Standard für neue Chats',
    intro:
      'Öffne einen neuen Hauptchat mit deinem privaten Assistenten und wähle den Erstellungsmodus, um eine Erweiterung zu entwerfen.',
    headings: ['Was du entwerfen kannst', 'Wer den Modus nutzen kann', 'Erweiterung aktivieren'],
    drafts:
      'Bitte um den Entwurf eines Werkzeugs, einer Ansicht oder eines Profils. Beschreibe das Ziel, die benötigten Dateien und die Prüfschritte.',
    review:
      'Der Assistent kann die Erweiterung und ihre Prüfschritte entwerfen. Prüfe den Entwurf, die Zielumgebung und die Berechtigungen. Bestätige Installation und Aktivierung einzeln.',
    employeeAccess:
      'Nur dein privater Assistent kann den Erstellungsmodus nutzen. Teammitglieder verwenden die Erweiterungen, für die du sie berechtigt hast.',
    exampleLabel: 'Beispielaufgabe',
    examples: [
      [
        'Eine Ansicht entwerfen',
        'Skizziere eine Seite für Projektnotizen und beschreibe, was die Seitenleiste für ihre Anzeige benötigt.',
      ],
      [
        'Ein Werkzeug entwerfen',
        'Entwirf ein Werkzeug für die Zusammenfassung von Testberichten. Zeige das Ergebnis an einem fiktiven Bericht und nenne die benötigten Dateien.',
      ],
      [
        'Ein Profil entwerfen',
        'Entwirf ein Profil für die Codeprüfung, das Dateien und Zeilen nennt und vor Änderungen nachfragt.',
      ],
    ],
  },
  pt: {
    sectionIntro:
      'Escolha o modo padrão das novas conversas principais com seu assistente particular.',
    setDefault: 'Definir como padrão para novas conversas',
    inUse: 'Padrão para novas conversas',
    intro:
      'Abra uma nova conversa principal com seu assistente particular e escolha o modo de criação para elaborar uma extensão.',
    headings: ['O que você pode elaborar', 'Quem pode usar', 'Ativar uma extensão'],
    drafts:
      'Peça um rascunho de ferramenta, página ou perfil. Descreva o objetivo, os arquivos necessários e como verificar o resultado.',
    review:
      'O assistente pode elaborar a extensão e os passos de verificação. Revise o rascunho, o ambiente de destino e as permissões. Confirme a instalação e a ativação separadamente.',
    employeeAccess:
      'Só o seu assistente particular pode usar o modo de criação. Os funcionários da equipe usam as extensões que você autorizar para eles.',
    exampleLabel: 'Exemplo de tarefa',
    examples: [
      [
        'Projetar uma página',
        'Esboce uma página de notas do projeto e indique o que a barra lateral precisa oferecer para exibi-la.',
      ],
      [
        'Elaborar uma ferramenta',
        'Elabore uma ferramenta para resumir relatórios de testes. Mostre a saída com um relatório fictício e liste os arquivos que ela precisa ler.',
      ],
      [
        'Elaborar um perfil',
        'Elabore um perfil de revisão de código que cite os arquivos e as linhas e me consulte antes de editar.',
      ],
    ],
  },
}

export function privateCreatorGuide(locale: MainLocale) {
  const guide = guides[locale]
  return {
    sectionIntro: guide.sectionIntro,
    setDefault: guide.setDefault,
    inUse: guide.inUse,
    presetCordisDescription: guide.intro,
    guideCordisIntro: guide.intro,
    guideCordisExplanation: [
      '### ' + guide.headings[0],
      guide.drafts,
      '### ' + guide.headings[1],
      guide.employeeAccess,
      '### ' + guide.headings[2],
      guide.review,
    ].join('\n\n'),
    guideExampleTask: guide.exampleLabel,
    guideCordisUsage: guide.examples
      .map(([title, prompt]) => '### ' + title + '\n\n> ' + prompt)
      .join('\n\n'),
  }
}
