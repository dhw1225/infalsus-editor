import { Dialog } from "../ui/Dialog";
import { BrandMark } from "../ui/BrandMark";

export function AboutDialog({ open, onClose, desktopRuntime }: {
  open: boolean;
  onClose: () => void;
  desktopRuntime: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="In Falsus Chart Studio" className="about-dialog">
      <BrandMark />
      <p className="about-edition">{desktopRuntime ? "桌面版" : "浏览器版"} · v{__APP_VERSION__}</p>
      <p>非官方社区制谱工具。<br />与 lowiro 或游戏开发团队无隶属、授权或背书关系。</p>
      <p>
        {desktopRuntime
          ? "工程保存在你选择的文件夹里。应用不会扫描游戏目录。"
          : "便携工程 JSON 不含音频和曲绘，请单独保存。"}
        <br />{desktopRuntime ? "偏好与恢复数据保存在本机。" : "偏好与恢复数据保存在当前浏览器。"}
      </p>
      <section className="about-licenses">
        <h3>第三方许可</h3>
        <p>Inter Variable <span>SIL Open Font License 1.1</span></p>
        <p>Lucide Icons <span>ISC License</span></p>
      </section>
    </Dialog>
  );
}
