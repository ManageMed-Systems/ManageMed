# ManageMed One 硬件与云端协议评审

《CLOUD_PROTOCOL(1).md》可以作为 ESP32 药箱与网站的第一版联调协议。现有 ManageMed 已有设备遥测和虚拟开柜的后端流程。协议中的处方查询和照片核验是待实现的接口。

| 功能 | ManageMed 现状 | 接入事项 |
| --- | --- | --- |
| 药箱心跳、门锁和门磁 | Supabase 接收设备事件 | 将 Hub 编号、药柜和药格映射到已登记的设备 |
| 网站开关药柜 | 虚拟柜支持提交指令、超时和回执 | 实体接入前先确定关门靠手动合门后上锁，还是由电机驱动 |
| RFID 查找用药任务 | 云端已有护士任务、医嘱版本和医院权限 | 新增 RFID 绑定与会话，将医院、设备、护士和任务绑定到同一会话 |
| 包装条码和最终照片核验 | 护士端可以在任务内拍照预览 | 图片上传、条码后端和 YOLO 识别分别接入 |

设备提交有效会话与药格标识，后端从经过授权的任务和医嘱版本读取预期条码。RFID 和会话标识应放在合适的请求头或请求体里，避免进入 URL 和访问日志。接口可以部署在 Supabase Edge Functions，网站继续由 GitHub Pages 托管。[Supabase 路由文档](https://supabase.com/docs/guides/functions/routing) · [OWASP 数据保护指南](https://devguide.owasp.org/en/04-design/02-web-app-checklist/08-protect-data/)

`GREEN` 应表示检测通过、等待护士确认。颜色、形状和数量用于辅助核对。长按只确认操作意图。提前或逾期给药规则由机构确认，并由业务流程检查。[ISMP 用药安全指南](https://www.ismp.org/sites/default/files/attachments/2019-09/10-medication-safety-tips-for-hospitalized-patients.pdf)

建议第一轮使用演示数据，验证「刷卡找到任务 → 网站提交虚拟开柜 → 读取关门回执 → 护士登记结果」。之后分别验证实体锁、传感器和相机。传感器只能确认设备观测到的状态，给药记录仍由有权限的护士提交。
