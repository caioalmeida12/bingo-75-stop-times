import Mathlib.Basic.Real.Basic
import Mathlib.Analysis.Convex.Jensen

open scoped BigOperators

variable {ι : Type*}

theorem weighted_jensen_finite
    (s : Finset ι) (w u : ι → ℝ) (g : ℝ → ℝ)
    (hg : ConvexOn ℝ (Set.Icc (0 : ℝ) 1) g)
    (hw_nonneg : ∀ i ∈ s, 0 ≤ w i)
    (hw_sum : ∑ i ∈ s, w i = 1)
    (hu : ∀ i ∈ s, u i ∈ Set.Icc (0 : ℝ) 1) :
    g (∑ i ∈ s, w i * u i) ≤ ∑ i ∈ s, w i * g (u i) := by
  simpa [smul_eq_mul] using hg.map_sum_le hw_nonneg hw_sum hu
