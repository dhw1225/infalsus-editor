import { Dialog } from "../ui/Dialog";
import { BrandMark } from "../ui/BrandMark";

export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="In Falsus Chart Studio" eyebrow="ABOUT / DESKTOP TOOL" className="about-dialog">
      <div className="about-brand"><BrandMark /></div>
      <dl className="about-facts">
        <div><dt>版本</dt><dd>{__APP_VERSION__}</dd></div>
        <div><dt>工作方式</dt><dd>桌面工具 · 本地工程</dd></div>
      </dl>
      <p>这是一个非官方社区制谱工具，与 lowiro 或游戏开发团队无隶属、授权或背书关系。</p>
      <section className="about-licenses">
        <h3>第三方许可</h3>
        <p>Inter Variable Font — SIL Open Font License 1.1</p>
        <p>Lucide Icons — ISC License；当前领域图标为本项目原创 SVG。</p>
      </section>
      <p className="dialog-hint">工程、恢复数据与偏好均保存在本机；应用不会主动扫描或访问游戏安装目录。</p>
    </Dialog>
  );
}
