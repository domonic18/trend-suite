import 'server-only'
import type { CourseApprovalState } from '@trend-suite/contracts'

/** 签批状态判定（纯函数，arch/05 §12）：只看结构指纹，措辞/换图不失效。 */
export function approvalStateOf(
  latest: { structural_fingerprint: string } | null,
  structuralFingerprint: string,
): CourseApprovalState {
  if (!latest) return 'unsigned'
  return latest.structural_fingerprint === structuralFingerprint ? 'signed' : 'stale'
}
