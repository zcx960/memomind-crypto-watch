# MemoMind Crypto Watch · 虚拟币盯盘

用于 MemoMind One 的现货行情插件。手机设置自选币种，眼镜显示最新价和滚动 24 小时涨跌幅。默认是 **BTC、ETH、SOL、WIF / USDT**，最多可同时显示 4 个币种。

- 打开「自选设置」，用逗号或空格分隔币种代码，按输入顺序显示；报价币可选 USDT、USDC、BTC、EUR。点击「应用设置」时会先校验 Binance 是否提供对应的现货交易对。已授权存储时，下次打开会恢复设置。
- 行情来自 Binance Spot 公开 WebSocket，掉线时尝试 REST 轮询并重连；超时的报价会变灰并标记过期。没有账户、API Key、钱包、交易或项目后端。插件切到后台会暂停更新。
- 取决于设备所在网络能否访问 Binance 公开行情接口。这里显示的是单一交易所的行情，不是投资建议。

## 构建和安装

1. 准备 Node.js 18+、[MemoMind Plugin Open Platform](https://github.com/memomind-open/plugin-open-platform) 完整套件（Bridge 2.0）和 Desktop Studio。`/path/to/plugin-open-platform` 是同时包含 `PhoneSDK`、`GlassSDK` 和 `Studio` 的目录。
2. 在本仓库运行：

   ```sh
   npm test
   npm run build -- /path/to/plugin-open-platform
   ```

   生成 `dist/memomind-crypto-watch-0.2.0.mmpkg`。无需 `npm install`。
3. 确认 SDK 工作区内已有官方眼镜插件 **GM Web Bridge v2**。如未构建，在 SDK 根目录运行 `python3 GlassSDK/build.py build --example web_bridge`，生成 `GlassSDK/build-host/.build/web_bridge/web_bridge.gmp` 及配套审核附件。无需编写自定义眼镜插件。
4. 在 Desktop Studio 导入 SDK 工作区，再导入刚生成的 `.mmpkg`，确认右侧选中 `GM Web Bridge v2`，预览正常。将手机和电脑接入同一个可信局域网，用 MemoMind App 的「设置 → Memo 实验室 → 开发者工作台」扫描 Studio 的二维码。需已获开发者工作台权限。详见[官方扫码安装说明](https://open-platform.memo-mind.com/docs/get-started/quickstart/lan-install/)。

## 隐私与权限

插件需要 `network` 读取行情、`display` 同步到眼镜；可选 `storage` 在 MemoMind 本机存储自选设置、`device.events` 感知眼镜连接状态。只向 `data-api.binance.vision` 和 `data-stream.binance.vision` 请求所选交易对，不向项目作者发送数据。没有定位、麦克风和文件权限。

本仓库的项目源码采用 [MIT](LICENSE)。构建时从你本地的官方 SDK 取用 Web Bridge JavaScript；官方 SDK、眼镜桥接和 Studio 按 [MemoMind 平台条款](https://open-platform.memo-mind.com/terms)提供，不属于本项目 MIT 授权，也不随源码仓库分发。项目与 MemoMind、Binance 均无官方隶属关系。
