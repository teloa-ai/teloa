# S09 从语音设置选用 MiniMax 网页识别

原语音设置的「识别来源」、MiniMax 密钥框和单独保存识别设置的操作已接入平台。密钥保存后，页面显示仍在使用的来源。用户明确选用云端后，录音面板会标明本次使用 MiniMax；取消保留原稿，完成后将识别文字放回发起对话的草稿。[识别位置和授权](../../../../../docs/architecture/entrypoints/d3-voice-and-devices.md#录音在哪里识别d3-d01) · [设置步骤](../../../../../docs/deployment/local-startup.md#选用-minimax-网页语音识别)

| Firefox 视口 | 原语音设置                                                      | 新工作台的网页识别设置                                                         |
| ------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1280 × 880   | [原控件](skeleton-screens/original-voice-providers-desktop.png) | [凭据已保存并已选用](skeleton-screens/current-minimax-recognition-desktop.png) |
| 390 × 844    | [原控件](skeleton-screens/original-voice-providers-narrow.png)  | [窄屏设置](skeleton-screens/current-minimax-recognition-narrow.png)            |

原图的播报、音色和条件面板在[原界面对照](optional-voice-and-device-interfaces.md)有各自的验收范围。新图取自在正式平台登记合成凭据并完成选用后的 Firefox 页面，密码框为空。

## 接口与浏览器验收

- 在空数据库里检查默认本地识别。匿名和员工身份不能修改配置。保存密钥只登记专用加密凭据，普通应用凭据列表和轮换接口无法使用该密钥。密钥更换或移除后，当前选择回到本地。
- 凭据未保存、识别刚开始、已取消、录音格式不正确、缺少选用修订或修订过期时，受控服务收到的音频数均为 0。有效提交只包含语音文件、固定模型、返回格式与流选项。平台向固定地址发请求并拒绝重定向。[MiniMax 官方接口](https://platform.minimax.io/docs/api-reference/speech-to-text.md)
- 受控服务在实际 HTTP 上接收 multipart 波形，返回合成文字。两个 Firefox 标签页验证录音中途切换来源，原输入保留，云端没有收到这一段。有效录音仅追加到原草稿，平台仍有 0 条已发送消息。供应商返回错误时，客户端收到通用错误。发出请求后才切换来源时，该请求返回的文字不会进入草稿。[数据库、HTTP 和 Firefox 用例](../../../../../tests/community/minimax-recognition.test.mjs)

本轮构建后串行运行 MiniMax 识别、条件设置、网页语音 API 和浏览器录音四个测试文件，9/9 通过，耗时 2 分 5 秒。Firefox 和 Android Chrome 的本地录音回归、本机固定版 SenseVoice 的合成语音识别均在其中。[本地转写](../../../../../tests/community/web-voice.test.mjs) · [桌面和 Android 浏览器](../../../../../tests/community/web-voice-browser.test.mjs)

2026-11-28，在没有音频输出服务的 Ubuntu 虚拟机上，合成麦克风已打开，Firefox 的 `AudioContext` 仍停在 `suspended`，半秒内音频时钟前进了零秒。工作台结束输入并保留草稿。在同一虚拟机启动 PulseAudio 的虚拟输出后，同样的 Firefox 探针进入 `running`，半秒内音频时钟前进 0.49 秒。完整 MiniMax 测试文件用本地模拟识别服务复验 2/2 通过，用时 69 秒。再用 CI 的音频准备命令联跑网页录音和 MiniMax 两个文件，3 项通过，Android 条件项在这台虚拟机跳过。[CI 音频准备](../../../../../.github/workflows/ci.yml) · [录音与原草稿断言](../../../../../tests/community/minimax-recognition.test.mjs)

2026-11-29，Ubuntu 的 `f463134d` 整轮回归在点击「开始录音」后未看到录音状态。相同验收账号直接调用 `pactl info` 可找到正在运行的 PulseAudio，切换到 Docker 组的测试进程却报连接被拒。以相同代码和 Docker 组身份显式传入该账号的 `XDG_RUNTIME_DIR` 后，音频服务可达，包含本地模拟识别服务与 Firefox 的完整测试文件 2/2 通过，用时 57.6 秒。[录音与识别用例](../../../../../tests/community/minimax-recognition.test.mjs)

## 官方接口的一次实测

2026-11-25，项目负责人授权一次合成录音实测。在一次性部署中保存识别凭据并选用 MiniMax，录音开始时取得同一选择的修订号，经正式工作台上传接口提交一段 3.77 秒、16 kHz、单声道的合成录音，内容为核对 742 号工单。平台向官方 `asr-1.0` 接口发送 1 次。供应商返回 HTTP 401，平台返回 HTTP 503，原对话新增消息 0 条。此次未取得真实转写，也无法从响应确定凭据被拒的具体原因。实测结束后已清除测试部署的凭据。
