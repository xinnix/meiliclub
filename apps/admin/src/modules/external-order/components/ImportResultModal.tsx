import { Alert, Modal, Statistic, Table, Typography } from 'antd';
import type { ExternalOrderImportReport } from '@meiliclub/shared';

interface ImportResultModalProps {
  open: boolean;
  report: ExternalOrderImportReport | null;
  onClose: () => void;
}

/** 抖店订单导入结果报告：计数概览 + 失败行明细 + 脱敏提示 */
export function ImportResultModal({ open, report, onClose }: ImportResultModalProps) {
  if (!report) return null;

  return (
    <Modal open={open} onCancel={onClose} onOk={onClose} title="导入结果" width={640} footer={null}>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 16 }}>
        <Statistic title="总行数" value={report.totalRows} />
        <Statistic title="新导入" value={report.created} valueStyle={{ color: '#3f8600' }} />
        <Statistic title="跳过(无效状态)" value={report.invalidSkipped} />
        <Statistic
          title="解析失败"
          value={report.failed.length}
          valueStyle={{ color: '#cf1322' }}
        />
      </div>

      {report.phoneMaskedCount > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={`${report.phoneMaskedCount} 行买家手机号为平台脱敏格式`}
          description="抖音平台对导出订单的手机号默认脱敏，不影响用户核销——用户在小程序输入抖音订单号即可领取积分。"
        />
      )}
      {report.invalidSkipped > 0 && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={`${report.invalidSkipped} 行退款/关闭订单已自动跳过`}
        />
      )}

      {report.failed.length > 0 && (
        <>
          <Typography.Text type="secondary">以下行解析失败，未导入：</Typography.Text>
          <Table
            size="small"
            style={{ marginTop: 8 }}
            rowKey="row"
            pagination={{ pageSize: 5 }}
            columns={[
              { title: 'Excel 行号', dataIndex: 'row', width: 100 },
              { title: '原因', dataIndex: 'reason' },
            ]}
            dataSource={report.failed}
          />
        </>
      )}
    </Modal>
  );
}
