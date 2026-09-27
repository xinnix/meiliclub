import { describe, it, expect } from 'vitest';
import {
  LoginSchema,
  RegisterSchema,
  RefreshTokenSchema,
  CreateUserSchema,
  UpdateUserSchema,
  CreateRoleSchema,
  UpdateRoleSchema,
  AssignRoleSchema,
  BatchAssignRolesSchema,
  ResetPasswordSchema,
  CreateLiveCodeSchema,
  UpdateLiveCodeSchema,
} from './index';

describe('Auth Schemas', () => {
  describe('LoginSchema', () => {
    it('accepts valid login', () => {
      expect(LoginSchema.parse({ username: 'admin', password: 'pass123' })).toEqual({
        username: 'admin',
        password: 'pass123',
      });
    });

    it('rejects empty username', () => {
      expect(() => LoginSchema.parse({ username: '', password: 'pass' })).toThrow();
    });

    it('rejects empty password', () => {
      expect(() => LoginSchema.parse({ username: 'admin', password: '' })).toThrow();
    });
  });

  describe('RegisterSchema', () => {
    it('accepts valid registration', () => {
      const result = RegisterSchema.parse({
        username: 'testuser',
        email: 'test@example.com',
        password: 'password123',
      });
      expect(result.username).toBe('testuser');
      expect(result.email).toBe('test@example.com');
    });

    it('rejects short username', () => {
      expect(() =>
        RegisterSchema.parse({ username: 'ab', email: 'a@b.com', password: 'password123' }),
      ).toThrow();
    });

    it('rejects invalid email', () => {
      expect(() =>
        RegisterSchema.parse({ username: 'test', email: 'invalid', password: 'password123' }),
      ).toThrow();
    });

    it('rejects short password', () => {
      expect(() =>
        RegisterSchema.parse({ username: 'test', email: 'a@b.com', password: 'short' }),
      ).toThrow();
    });
  });

  describe('RefreshTokenSchema', () => {
    it('accepts valid token', () => {
      expect(RefreshTokenSchema.parse({ refreshToken: 'abc123' })).toEqual({
        refreshToken: 'abc123',
      });
    });
  });
});

describe('User Management Schemas', () => {
  describe('CreateUserSchema', () => {
    it('accepts valid input', () => {
      const result = CreateUserSchema.parse({
        username: 'newuser',
        email: 'new@example.com',
        password: 'securepass123',
      });
      expect(result.username).toBe('newuser');
    });

    it('rejects short username', () => {
      expect(() =>
        CreateUserSchema.parse({ username: 'ab', email: 'a@b.com', password: 'password123' }),
      ).toThrow();
    });
  });

  describe('UpdateUserSchema', () => {
    it('accepts partial update', () => {
      expect(UpdateUserSchema.parse({ isActive: false })).toEqual({ isActive: false });
    });

    it('accepts empty object', () => {
      expect(UpdateUserSchema.parse({})).toEqual({});
    });
  });

  describe('AssignRoleSchema', () => {
    it('accepts valid input', () => {
      expect(AssignRoleSchema.parse({ userId: '1', roleId: '2' })).toEqual({
        userId: '1',
        roleId: '2',
      });
    });
  });

  describe('BatchAssignRolesSchema', () => {
    it('accepts arrays', () => {
      expect(BatchAssignRolesSchema.parse({ userIds: ['1', '2'], roleIds: ['3', '4'] })).toEqual({
        userIds: ['1', '2'],
        roleIds: ['3', '4'],
      });
    });
  });

  describe('ResetPasswordSchema', () => {
    it('accepts valid input', () => {
      expect(ResetPasswordSchema.parse({ userId: '1', newPassword: 'newpass123' })).toEqual({
        userId: '1',
        newPassword: 'newpass123',
      });
    });

    it('rejects short password', () => {
      expect(() => ResetPasswordSchema.parse({ userId: '1', newPassword: 'short' })).toThrow();
    });
  });
});

describe('Role Management Schemas', () => {
  describe('CreateRoleSchema', () => {
    it('accepts valid input with defaults', () => {
      const result = CreateRoleSchema.parse({ name: 'Editor', slug: 'editor' });
      expect(result.level).toBe(100);
    });

    it('rejects empty name', () => {
      expect(() => CreateRoleSchema.parse({ name: '', slug: 'editor' })).toThrow();
    });
  });

  describe('UpdateRoleSchema', () => {
    it('accepts partial update', () => {
      expect(UpdateRoleSchema.parse({ name: 'New Name' })).toEqual({ name: 'New Name' });
    });
  });
});

describe('LiveCode Schemas', () => {
  describe('CreateLiveCodeSchema', () => {
    it('accepts minimal input with defaults', () => {
      const result = CreateLiveCodeSchema.parse({ name: '618 包裹卡' });
      expect(result.state).toBeUndefined();
      expect(result.memberUserids).toEqual([]);
      expect(result.autoTags).toEqual([]);
    });

    it('normalizes string autoTags to objects', () => {
      const result = CreateLiveCodeSchema.parse({ name: '门店立牌', autoTags: ['来自门店'] });
      expect(result.autoTags).toEqual([{ name: '来自门店' }]);
    });

    it('accepts object autoTags as-is', () => {
      const result = CreateLiveCodeSchema.parse({
        name: '门店立牌',
        autoTags: [{ name: '来自门店', tagId: 'etTAG1' }],
      });
      expect(result.autoTags).toEqual([{ name: '来自门店', tagId: 'etTAG1' }]);
    });

    it('rejects name over 50 chars', () => {
      expect(() => CreateLiveCodeSchema.parse({ name: 'x'.repeat(51) })).toThrow();
    });
  });

  describe('UpdateLiveCodeSchema', () => {
    it('normalizes string autoTags and accepts partial update', () => {
      const result = UpdateLiveCodeSchema.parse({ name: '新名称', autoTags: ['VIP'] });
      expect(result).toEqual({ name: '新名称', autoTags: [{ name: 'VIP' }] });
    });
  });
});
