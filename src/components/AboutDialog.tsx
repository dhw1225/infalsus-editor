import { Dialog } from "../ui/Dialog";
import { StudioArtwork } from "../ui/StudioArtwork";

export function AboutDialog({ open, onClose, desktopRuntime }: {
  open: boolean;
  onClose: () => void;
  desktopRuntime: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="In Falsus Chart Studio" eyebrow="ABOUT" className="about-dialog">
      <StudioArtwork />
      <p className="about-edition">{desktopRuntime ? "桌面版" : "浏览器版"} · v{__APP_VERSION__}</p>
      <p>这是一个非官方社区制谱工具，与 lowiro 或游戏开发团队无隶属、授权或背书关系。</p>
      <p>
        {desktopRuntime
          ? "工程保存在你选择的本地目录。应用不会主动扫描游戏安装目录。"
          : "保存时下载便携工程 JSON，音频和曲绘需另行保留。"}
        {desktopRuntime ? "偏好与恢复数据保存在本机。" : "偏好与恢复数据保存在当前浏览器。"}
      </p>
      <section className="about-licenses">
        <h3>第三方许可</h3>
        <p>Inter Variable <span>SIL Open Font License 1.1</span></p>
        <p>Lucide Icons <span>ISC License</span></p>
      </section>
    </Dialog>
  );
}
