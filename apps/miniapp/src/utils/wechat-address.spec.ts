import { describe, expect, it } from 'vitest'
import { mapWechatAddress, normalizeWechatPhone } from './wechat-address'

describe('normalizeWechatPhone（微信手机号归一）', () => {
  it('去掉 +86 / 0086 / 86 前缀与空格', () => {
    expect(normalizeWechatPhone('+8613800138000')).toBe('13800138000')
    expect(normalizeWechatPhone('+86 138 0013 8000')).toBe('13800138000')
    expect(normalizeWechatPhone('008613800138000')).toBe('13800138000')
    expect(normalizeWechatPhone('8613800138000')).toBe('13800138000')
    expect(normalizeWechatPhone(' 138 0013 8000 ')).toBe('13800138000')
  })

  it('座机等非手机号原样保留（仅去空格）', () => {
    expect(normalizeWechatPhone('0592-1234567')).toBe('0592-1234567')
    expect(normalizeWechatPhone('0592 1234567')).toBe('05921234567')
    // 不误伤以 86 开头的非手机号
    expect(normalizeWechatPhone('86123456')).toBe('86123456')
  })

  it('空值兜底空串', () => {
    expect(normalizeWechatPhone('')).toBe('')
    expect(normalizeWechatPhone(undefined)).toBe('')
    expect(normalizeWechatPhone(null)).toBe('')
  })
})

describe('mapWechatAddress（微信收货地址 → 表单）', () => {
  it('完整字段映射', () => {
    expect(
      mapWechatAddress({
        userName: '林小芬',
        telNumber: '+86 13800138000',
        provinceName: '福建省',
        cityName: '厦门市',
        countyName: '思明区',
        detailInfo: '软件园二期望海路 1 号',
      }),
    ).toEqual({
      receiver: '林小芬',
      phone: '13800138000',
      province: '福建省',
      city: '厦门市',
      district: '思明区',
      detail: '软件园二期望海路 1 号',
    })
  })

  it('字段缺失兜底空串', () => {
    expect(mapWechatAddress(undefined)).toEqual({
      receiver: '',
      phone: '',
      province: '',
      city: '',
      district: '',
      detail: '',
    })
    expect(mapWechatAddress({ userName: '林小芬' })).toEqual({
      receiver: '林小芬',
      phone: '',
      province: '',
      city: '',
      district: '',
      detail: '',
    })
  })

  it('字段首尾空白裁剪', () => {
    expect(
      mapWechatAddress({
        userName: ' 林小芬 ',
        telNumber: ' 13800138000 ',
        provinceName: ' 福建省 ',
        cityName: ' 厦门市 ',
        countyName: ' 思明区 ',
        detailInfo: ' 望海路 1 号 ',
      }),
    ).toEqual({
      receiver: '林小芬',
      phone: '13800138000',
      province: '福建省',
      city: '厦门市',
      district: '思明区',
      detail: '望海路 1 号',
    })
  })
})
