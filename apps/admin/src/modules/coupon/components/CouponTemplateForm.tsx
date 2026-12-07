import { StandardForm } from '../../../shared/components/StandardForm';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { couponTemplateFields } from './couponTemplateFields';

export function CouponTemplateForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={couponTemplateFields} />;
}
