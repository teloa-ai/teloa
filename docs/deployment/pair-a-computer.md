# 从工作台配对一台电脑

用 Compose 启动后，助手默认在自己的容器中工作。想让助手在某台电脑的项目里工作，可在「设置 → 执行位置」配对它。目标可以是运行 Compose 的宿主机，也可以是能连接到平台的另一台电脑。用 pnpm 启动时，本机助手已经随平台接入。[选择启动方式](local-startup.md)

1. 在目标电脑的 Teloa 项目目录运行 `pnpm install --frozen-lockfile` 和 `pnpm --filter @teloa/node... build`。在该电脑上的终端生成身份文件。如果平台也在这台电脑上，保留 `--platform-host`。接入另一台电脑时省略它。

   ```sh
   node packages/teloa/node/lib/cli.js pairing-info --platform-host > teloa-node-info.json
   ```

2. 登录工作台，进入「设置 → 执行位置 → 配对电脑」，配对宿主机时勾选「这台电脑也运行平台」。选择生成的 JSON 文件，点「核对配对信息」。如果文件缺少同机标记，用第 1 步的命令重新生成并选择新文件。平台校验 Node 签名后显示机器名、执行账号、默认目录和公钥。核对显示的权限范围，点「确认配对」，下载 `teloa-pairing.json`。在确认前关闭窗口即可取消。若意外关闭了下载窗口，用同一份身份文件重新确认即可取回原配对。
3. 将配对文件保存到目标电脑，用刚才生成身份文件的系统账号和 Node 日志库，在 Teloa 项目目录执行工作台给出的连接命令。下面以同机回环地址为例，`--pairing` 填下载文件的实际路径。

   ```sh
   node packages/teloa/node/lib/cli.js connect --platform-host \
     --pairing ./teloa-pairing.json --endpoint ws://127.0.0.1:3000/node/control
   ```

4. 在「执行位置」点「刷新」，查看该电脑是否在线。回到助手对话，在输入框旁主动选择这台电脑和项目目录。文件浏览器和新终端使用所选目标。业务团队仍用各自的环境。[选择环境与目录](../teams/conversation-environments.md) · [终端的账号](../teams/environment-terminals.md)

要指定默认项目，在生成身份文件和连接时都传入 `--workspace /path/to/project`。可选的 `--name`、`--kind` 和 `--database` 同样使用一致的设置。工作台接收的是 Node 签名的环境说明；用于证明身份的私钥留在目标电脑的日志库。平台和该电脑是否在同一台机器，由运行 Node 的人声明。[宿主机权限范围](../architecture/foundation/a2-teloa-node/host-trust.md)

跨机器连接时，用目标电脑能访问的平台地址替换回环地址。WSS 加密传输，WS 也可使用，沿途设备可读取或篡改明文。平台主动连接 Node 的办理方式见[双向连接协议](../architecture/foundation/a2-teloa-node/node-protocol.md)。

退出 Node 进程会使电脑离线；再次运行同一连接命令即可恢复。要撤销其权限，在「执行位置」选中电脑并确认「解除配对」。原配对和已打开的终端会失效。需要重新接入时，在目标上重新生成一份身份文件并确认。

## 核对组件状态

进入「设置 → 组件状态」，点「选择执行环境」，选择自己的电脑或一个团队环境。展开组件可以查看 Node、适配器和引擎各自的名称与安装版本。

- 「本次连接报告」表示该 Node 在当前连接中报告了这些版本。
- 「上次报告」附有平台收到报告的时间。电脑离线、解除配对或改用不报告版本的旧 Node 后，仍可查看这份记录。
- 「尚无版本报告」表示平台还没有收到该环境的报告。报告中缺少引擎信息时，引擎一栏显示未知。

展开「平台模块」或搜索模块名，可以查看平台所用的 Cordis 版本和模块状态。若要核对某一次执行，打开该次执行的诊断记录。[运行诊断与可见范围](../architecture/core/b7-observability-and-audit.md)
