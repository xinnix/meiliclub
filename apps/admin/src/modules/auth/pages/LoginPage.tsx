import { Form, Input, Button, Card, App } from 'antd';
import { UserOutlined, LockOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext';
import { useState } from 'react';
import './LoginPage.css';

export const LoginPage = () => {
  const { login: authLogin } = useAuth();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [isLoading, setIsLoading] = useState(false);
  const { message } = App.useApp();

  const onFinish = async (values: any) => {
    setIsLoading(true);
    try {
      await authLogin(values.username, values.password);
      message.success('登录成功');
      navigate('/dashboard');
    } catch (error: any) {
      message.error(error?.message || '登录失败');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-background">
        <div className="login-card-wrapper">
          <Card className="login-card" bordered={false}>
            <div className="login-header">
              <h1>如故 Remo</h1>
              <p>商家工作台</p>
            </div>
            <Form form={form} name="login" onFinish={onFinish} autoComplete="off" size="large">
              <Form.Item
                name="username"
                label="用户名"
                rules={[{ required: true, message: '请输入用户名' }]}
              >
                <Input prefix={<UserOutlined />} placeholder="用户名或邮箱" />
              </Form.Item>
              <Form.Item
                name="password"
                label="密    码"
                rules={[{ required: true, message: '请输入密码' }]}
              >
                <Input.Password prefix={<LockOutlined />} placeholder="密码" />
              </Form.Item>
              <Form.Item>
                <Button type="primary" htmlType="submit" block loading={isLoading}>
                  登录
                </Button>
              </Form.Item>
            </Form>
            {import.meta.env.DEV && (
              <div
                style={{
                  marginTop: 16,
                  padding: '12px',
                  background: '#f6f8fa',
                  borderRadius: 6,
                  fontSize: 12,
                  color: '#666',
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4, color: '#333' }}>测试账号</div>
                <div>管理员：superadmin / password123</div>
                <div>小程序：user@example.com / password123</div>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
