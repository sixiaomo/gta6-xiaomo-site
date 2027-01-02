/* ============================================================================
   r17-dl-config.js —— 下载方式选择弹层「唯一配置入口」（改链接 / 改文案只动这个文件）
   ----------------------------------------------------------------------------
   ▶ 现在 5 张卡（从左到右）：魔搭安装包｜GitHub 便携 ZIP｜国内加速镜像｜夸克网盘｜迅雷网盘（r26 切换 ModelScope 正式版直链；r23 新增 ghproxy.net 镜像）
   ▶ 改链接 / 追加通道：把分享链接填进对应渠道的 url 字段即可（https://…），保存刷新后立即生效。
   ▶ url 留空 ""（或不填）时：卡片显示「链接待补充」且不可点击，不会跳转任何地址，也不编造链接。
   ▶ 安装包卡片使用魔搭 ModelScope 公开数据集直链（7.1 双引擎完整版 XINMO-7.1-DualEngine-Setup.exe，
       2,933,659,440 字节，SHA256 F0F07EFE…253464），不走 GitHub Release / 腾讯云 / CloudBase。
   ============================================================================ */
window.XM_DL_CONFIG = {
  kicker: "DOWNLOAD · 选择下载方式",
  title: "选择下载方式",
  meta: "XINMO 7.1 启动器 · V7.1 · Windows 10 / 11 · 64 位 · 安装包 / 便携 ZIP",
  note: "五条通道：魔搭安装包（ModelScope 直链）/ 魔搭便携 ZIP（7.1 免安装解压即用）/ 国内加速镜像（第三方 ghproxy.net，仅缓存 GitHub 旧版 7.0.7 资产）/ 夸克网盘 / 迅雷网盘（提取码 d8yh）。安装包 XINMO-7.1-DualEngine-Setup.exe：2,933,659,440 字节，SHA256 F0F07EFE…253464；便携版 XINMO-7.1-DualEngine-Portable.zip：3,006,182,274 字节，SHA256 D2BC74E4…10B3B077。旧版 7.0.7 用户可直接应用内检查更新（自动先装 7.0.7.2 补丁再升 7.1）；也可以直接从本页下载 7.1 完整安装包覆盖安装，存档与个人配置不会被覆盖。",

  channels: [
    /* ---------- 1｜魔搭安装包（ModelScope 公开数据集直链 · 官方渠道） ---------- */
    {
      id: "github",
      icon: "github",
      name: "魔搭安装包",
      sub: "ModelScope 公开数据集直链 · 官方渠道",
      tag: "官方直链 · 推荐",
      desc: "从魔搭 ModelScope 公开数据集直接下载 Windows 双引擎完整版安装包 XINMO-7.1-DualEngine-Setup.exe（2,933,659,440 字节；SHA256 F0F07EFE…253464）。",
      cta: "下载安装包",
      url: "https://modelscope.cn/datasets/sixiaomo/XINMO-Launcher/resolve/master/release/XINMO-7.1-DualEngine-Setup.exe"
    },

    /* ---------- 2｜魔搭便携 ZIP（7.1 双引擎免安装版 · ModelScope 公开数据集直链） ---------- */
    {
      id: "github-zip",
      icon: "zip",
      name: "魔搭便携 ZIP",
      sub: "免安装 · 解压即用（7.1 双引擎完整版）",
      tag: "免安装 · 便携",
      desc: "魔搭 ModelScope 公开数据集直链下载 7.1 双引擎便携版压缩包 XINMO-7.1-DualEngine-Portable.zip（3,006,182,274 字节 / 2.80 GB；SHA256 D2BC74E4…10B3B077）：免安装，解压到任意目录直接运行 XINMO 7.1.exe 即用。",
      cta: "下载便携 ZIP",
      url: "https://modelscope.cn/datasets/sixiaomo/XINMO-Launcher/resolve/master/release/XINMO-7.1-DualEngine-Portable.zip"
    },

    /* ---------- 3｜国内加速镜像（第三方 ghproxy.net；只 302 跳转到 GitHub 旧版资产地址，不改内容） ---------- */
    {
      id: "mirror",
      icon: "mirror",
      name: "国内加速镜像",
      sub: "ghproxy.net 加速 · 旧版 7.0.7 资产",
      tag: "国内加速 · 第三方",
      desc: "通过第三方 GitHub 加速节点 ghproxy.net 下载 GitHub 旧版 7.0.7 资产（只做 302 跳转，文件内容不变；7.1 请使用魔搭安装包）。镜像节点仅缓存 GitHub 旧版安装包与便携 ZIP。",
      links: [
        { label: "下载安装包（旧版 7.0.7）", url: "https://ghproxy.net/https://github.com/sixiaomo/XINMO-Launcher/releases/download/v7.0.7/Xinmo70-VODKA-rc3-HAN-Setup-7.0.7.exe" },
        { label: "下载便携 ZIP（旧版 7.0.7）", url: "https://ghproxy.net/https://github.com/sixiaomo/XINMO-Launcher/releases/download/v7.0.7/Xinmo70-VODKA-rc3-HAN-Portable-7.0.7.zip" }
      ]
    },

    /* ---------- 4｜夸克网盘（国内分流；旧版 7.0.7） ---------- */
    {
      id: "quark",
      icon: "quark",
      name: "夸克网盘",
      sub: "夸克网盘分享 ·「1⭐给他爱6最新中文启动器」",
      tag: "网盘分流 · 旧版 7.0.7",
      desc: "国内网盘分流：夸克网盘「1⭐给他爱6最新中文启动器」，保存到你的夸克网盘后再下载。【旧版 7.0.7 网盘分流，非 7.1；7.1 请使用魔搭安装包】",
      cta: "打开夸克网盘",
      url: "https://pan.quark.cn/s/f29387f05325"
    },

    /* ---------- 5｜迅雷网盘（国内分流，提取码 d8yh；旧版 7.0.7） ---------- */
    {
      id: "xunlei",
      icon: "xunlei",
      name: "迅雷网盘",
      sub: "迅雷网盘分享 · 提取码 d8yh",
      tag: "网盘分流 · 旧版 7.0.7",
      desc: "国内网盘分流：迅雷网盘「1⭐给他爱6最新中文启动器」，提取码 d8yh，保存到你的迅雷网盘后再下载。【旧版 7.0.7 网盘分流，非 7.1；7.1 请使用魔搭安装包】",
      cta: "打开迅雷网盘",
      url: "https://pan.xunlei.com/s/VP9vje_LkaACfsf22YBPopDyA1?pwd=d8yh"
    }
  ]
};
