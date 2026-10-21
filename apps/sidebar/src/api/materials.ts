import { apiGet } from './http';

export interface MaterialBrief {
  id: string;
  title: string;
  channel: string;
  contentType: string;
  imageCount: number;
  updatedAt: string;
}

export interface MaterialDetail {
  id: string;
  title: string;
  channel: string;
  contentType: string;
  titleOptions: string[];
  body: string;
  hashtags: string[];
  publishNotes: string;
  aiGenerated: boolean;
  disclaimer: string | null;
  images: { id: string; url: string; caption: string | null }[];
}

/** 派给我的公域物料列表(F10 P3,EXPORTED 且 assignee = 我) */
export function fetchMaterials(token: string) {
  return apiGet<MaterialBrief[]>('/sidebar/materials', token);
}

/** 物料详情(卡片文案 + 按序图片) */
export function fetchMaterialDetail(token: string, id: string) {
  return apiGet<MaterialDetail>(`/sidebar/materials/${id}`, token);
}
