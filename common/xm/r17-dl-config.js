/* ============================================================================
   r17-dl-config.js —— 下载方式选择弹层「唯一配置入口」（改链接 / 改文案只动这个文件）
   ----------------------------------------------------------------------------
   ▶ 现在 5 张卡（从左到右）：GitHub 安装包｜GitHub 便携 ZIP｜国内加速镜像｜夸克网盘｜迅雷网盘（r25 同步 7.1 全量修复版；r23 新增 ghproxy.net 镜像）
   ▶ 改链接 / 追加通道：把分享链接填进对应渠道的 url 字段即可（https://…），保存刷新后立即生效。
   ▶ url 留空 ""（或不填）时：卡片显示「链接待补充」且不可点击，不会跳转任何地址，也不编造链接。
   ▶ GitHub 安装包卡片固定使用 GitHub Release 资产直链（v7.1 全量修复版资产 Xinmo70-VODKA-rc3-HAN-Setup-7.1.exe，
       939,698,584 字节，SHA256 2D93BE51CFD022CD65A0CCC56415969A7E0B374076FCA8EE5DDFD06486464AA3），
       不走腾讯云 / CloudBase —— CloudBase 只放小体积配置/接口，不放安装包。
   ============================================================================ */
window.XM_DL_CONFIG = {
  kicker: "DOWNLOAD · 选择下载方式",
  title: "选择下载方式",
  meta: "XINMO 7.0 启动器 · V7.1 · Windows 10 / 11 · 64 位 · 安装包 / 便携 ZIP",
  note: "五条通道：GitHub 安装包 / GitHub 便携 ZIP（免安装）/ 国内加速镜像（第三方 ghproxy.net）/ 夸克网盘 / 迅雷网盘（提取码 d8yh）。安装包 Xinmo70-VODKA-rc3-HAN-Setup-7.1.exe：939,698,584 字节，SHA256 2d93be51…464aa3；便携 ZIP（1,039,534,571 字节；SHA256 b711ea4a…58d92a）；下载后可用 SHA256 校验。",

  channels: [
    /* ---------- 1｜GitHub 安装包（官方渠道，不要改成腾讯云 / CloudBase 地址） ---------- */
    {
      id: "github",
      icon: "github",
      name: "GitHub 安装包",
      sub: "GitHub Releases 资产直链 · 官方渠道",
      tag: "官方直链 · 推荐",
      desc: "从 GitHub Releases 直接下载 Windows 安装包 Xinmo70-VODKA-rc3-HAN-Setup-7.1.exe（939,698,584 字节；SHA256 2d93be51…464aa3）。",
      cta: "下载安装包",
      url: "https://github.com/sixiaomo/XINMO-Launcher/releases/download/v7.1/Xinmo70-VODKA-rc3-HAN-Setup-7.1.exe"
    },

    /* ---------- 2｜GitHub 便携 ZIP（免安装；R7 重打替换后资产，直链已写入） ---------- */
    {
      id: "github-zip",
      icon: "zip",
      name: "GitHub 便携 ZIP",
      sub: "免安装 · 解压即用",
      tag: "免安装 · 便携",
      desc: "GitHub Releases 便携版压缩包 Xinmo70-VODKA-rc3-HAN-Portable-7.1.zip（1,039,534,571 字节；SHA256 b711ea4a…58d92a）：免安装，解压到任意目录即用，适合不方便运行 exe 安装包的 Windows 环境。",
      cta: "下载便携 ZIP",
      url: "https://github.com/sixiaomo/XINMO-Launcher/releases/download/v7.1/Xinmo70-VODKA-rc3-HAN-Portable-7.1.zip"
    },

    /* ---------- 3｜国内加速镜像（第三方 ghproxy.net；只 302 跳转到 GitHub 官方签名资产地址，不改内容，不经过腾讯云） ---------- */
    {
      id: "mirror",
      icon: "mirror",
      name: "国内加速镜像",
      sub: "ghproxy.net 加速 · 安装包 + 便携 ZIP",
      tag: "国内加速 · 第三方",
      desc: "通过第三方 GitHub 加速节点 ghproxy.net 下载官方 Release 资产（只做 302 跳转到 GitHub 签名直链，文件内容不变；若节点失效请改用 GitHub 直链或网盘）。安装包与便携 ZIP 均可下载。",
      links: [
        { label: "下载安装包", url: "https://ghproxy.net/https://github.com/sixiaomo/XINMO-Launcher/releases/download/v7.1/Xinmo70-VODKA-rc3-HAN-Setup-7.1.exe" },
        { label: "下载便携 ZIP", url: "https://ghproxy.net/https://github.com/sixiaomo/XINMO-Launcher/releases/download/v7.1/Xinmo70-VODKA-rc3-HAN-Portable-7.1.zip" }
      ]
    },

    /* ---------- 4｜夸克网盘（国内分流） ---------- */
    {
      id: "quark",
      icon: "quark",
      name: "夸克网盘",
      sub: "夸克网盘分享 ·「1⭐给他爱6最新中文启动器」",
      tag: "网盘分流",
      desc: "国内网盘分流：夸克网盘「1⭐给他爱6最新中文启动器」，保存到你的夸克网盘后再下载安装包。【旧版 7.0.7 网盘分流，非 7.1；7.1 请使用 GitHub/ModelScope 官方资产】",
      cta: "打开夸克网盘",
      url: "https://pan.quark.cn/s/f29387f05325"
    },

    /* ---------- 5｜迅雷网盘（国内分流，提取码 d8yh） ---------- */
    {
      id: "xunlei",
      icon: "xunlei",
      name: "迅雷网盘",
      sub: "迅雷网盘分享 · 提取码 d8yh",
      tag: "网盘分流",
      desc: "国内网盘分流：迅雷网盘「1⭐给他爱6最新中文启动器」，提取码 d8yh，保存到你的迅雷网盘后再下载安装包。【旧版 7.0.7 网盘分流，非 7.1；7.1 请使用 GitHub/ModelScope 官方资产】",
      cta: "打开迅雷网盘",
      url: "https://pan.xunlei.com/s/VP9vje_LkaACfsf22YBPopDyA1?pwd=d8yh"
    }
  ]
};