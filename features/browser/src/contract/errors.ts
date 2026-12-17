import { defineErrors } from '@poietica/contract-kit'

export const browserErrors = defineErrors('browser', {
  invalid_url: '无法识别的地址',
  tab_not_found: '标签不存在',
  unsupported_rpc: '内置浏览器不支持这条浏览器命令',
  relay_tab_missing: '浏览器面板里没有这个标签',
  relay_address_rejected: '浏览器面板打不开这个地址',
})
