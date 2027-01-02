// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! Deterministic pure-Rust sparse LU solver with partial pivoting.
//!
//! Uses column-oriented left-looking Gilbert–Peierls factorization over `Vec`
//! indices only — no hash maps, no threads, no wall clock, no external crates.
//! Every step runs an iterative post-order DFS (safe against stack overflow on
//! deep ladders in WASM) and sorts the resulting pivot set in ascending order
//! so floating-point elimination order is fully deterministic across native and
//! `wasm32` hosts.
//!
//! Triplet entries are collected during MNA stamping, stably sorted and summed
//! into sorted row vectors (so diode series-resistance row elimination operates
//! directly in sparse form without allocating a dense `dim * dim` matrix), then
//! converted to CSC columns for factorization.

use core::cmp::Ordering;

/// Matrix dimension at or below which a single electrical island stays on the
/// existing dense LU fast path. Larger islands use [`SparseLu`] without
/// allocating any `dim * dim` buffer.
pub const SPARSE_THRESHOLD: usize = 64;

/// A conductance into one node above this (siemens, 1 fΩ) can cost the matrix
/// its pivot when driven by an ideal source with no series resistance.
pub(crate) const RUNAWAY_SIEMENS: f64 = 1e15;

/// Smallest `pivot * g` expected from a lost pivot caused by a runaway
/// conductance `g`. A genuinely floating node leaves zero or rounding noise.
pub(crate) const RUNAWAY_PIVOT_PRODUCT: f64 = 1e-3;

/// Minimum accepted pivot magnitude during elimination.
pub(crate) const PIVOT_MIN: f64 = 1e-30;

/// Failure returned by [`SparseLu::factorize`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SparseError {
    /// Elimination found no usable pivot at pivot step `row`.
    Singular {
        /// Zero-based pivot step index.
        row: usize,
    },
    /// A runaway conductance into `node` drove the pivot below [`PIVOT_MIN`].
    RunawayConductance {
        /// Zero-based local node index with the largest diagonal magnitude.
        node: usize,
        /// Diagonal conductance magnitude in siemens.
        siemens: f64,
    },
}

/// Deterministic left-looking sparse LU solver (`P * A = L * U`) with partial
/// pivoting over `f64` values.
#[derive(Debug, Clone)]
pub struct SparseLu {
    dim: usize,
    triplets: Vec<(usize, usize, f64)>,
    rows: Vec<Vec<(usize, f64)>>,
    rows_finalized: bool,
    merge_buf: Vec<(usize, f64)>,
    a_cols: Vec<Vec<(usize, f64)>>,
    /// Unit lower-triangular factor `L` stored column-by-column.
    /// During factorization entries are `(orig_row, factor)`; after
    /// factorization completes they are remapped to `(piv_row, factor)`.
    l_cols: Vec<Vec<(usize, f64)>>,
    /// Strictly upper-triangular entries of `U` stored column-by-column as
    /// `(piv_row, value)` with `piv_row < col`.
    u_cols: Vec<Vec<(usize, f64)>>,
    u_diag: Vec<f64>,
    /// Pivot step `k` -> original row index.
    perm: Vec<usize>,
    /// Original row index -> pivot step `k`, or `usize::MAX` if unpivoted.
    pinv: Vec<usize>,
    work: Vec<f64>,
    seen: Vec<u32>,
    stamp: u32,
    touched: Vec<usize>,
    toporder: Vec<usize>,
    dfs_stack: Vec<(usize, usize)>,
}

impl SparseLu {
    /// Allocate an empty sparse LU workspace for a `dim * dim` system.
    /// Only `O(dim)` memory is allocated up front; nonzero storage grows with
    /// the stamped sparsity pattern.
    pub fn new(dim: usize) -> Self {
        Self {
            dim,
            triplets: Vec::new(),
            rows: vec![Vec::new(); dim],
            rows_finalized: false,
            merge_buf: Vec::new(),
            a_cols: vec![Vec::new(); dim],
            l_cols: vec![Vec::new(); dim],
            u_cols: vec![Vec::new(); dim],
            u_diag: vec![0.0; dim],
            perm: vec![0; dim],
            pinv: vec![usize::MAX; dim],
            work: vec![0.0; dim],
            seen: vec![0; dim],
            stamp: 0,
            touched: Vec::new(),
            toporder: Vec::new(),
            dfs_stack: Vec::new(),
        }
    }

    /// Matrix dimension.
    pub fn dim(&self) -> usize {
        self.dim
    }

    /// Total number of stored nonzero entries in `L` and `U` (including the
    /// `dim` diagonal pivots of `U`).
    pub fn nnz_factors(&self) -> usize {
        let l_nnz: usize = self.l_cols.iter().map(Vec::len).sum();
        let u_nnz: usize = self.u_cols.iter().map(Vec::len).sum();
        self.u_diag.len() + l_nnz + u_nnz
    }

    /// Reset assembly buffers for a new matrix stamp while keeping allocated
    /// capacities.
    pub fn clear(&mut self) {
        self.triplets.clear();
        self.rows_finalized = false;
    }

    /// Accumulate a triplet `(row, col, value)` into the matrix. Duplicate
    /// `(row, col)` entries are summed deterministically in insertion order
    /// when [`Self::finalize_rows`] runs.
    #[inline]
    pub fn push_triplet(&mut self, row: usize, col: usize, value: f64) {
        debug_assert!(row < self.dim && col < self.dim);
        debug_assert!(
            !self.rows_finalized,
            "cannot push triplets after finalize_rows without clear"
        );
        if value != 0.0 {
            self.triplets.push((row, col, value));
        }
    }

    /// Sort accumulated triplets stably by `(row, col)`, sum duplicates in
    /// insertion order, and populate sorted row vectors. Safe to call multiple
    /// times before [`Self::clear`].
    pub fn finalize_rows(&mut self) {
        if self.rows_finalized {
            return;
        }
        for row in &mut self.rows {
            row.clear();
        }
        if !self.triplets.is_empty() {
            // Stable sort preserves insertion order for duplicate (row, col)
            // pairs so floating-point summation is 100% deterministic.
            self.triplets.sort_by_key(|&(row, col, _)| (row, col));
            let mut iter = self.triplets.iter().copied();
            if let Some((mut cur_row, mut cur_col, mut cur_val)) = iter.next() {
                for (row, col, val) in iter {
                    if row == cur_row && col == cur_col {
                        cur_val += val;
                    } else {
                        if cur_val != 0.0 {
                            self.rows[cur_row].push((cur_col, cur_val));
                        }
                        cur_row = row;
                        cur_col = col;
                        cur_val = val;
                    }
                }
                if cur_val != 0.0 {
                    self.rows[cur_row].push((cur_col, cur_val));
                }
            }
        }
        self.rows_finalized = true;
    }

    /// Replace row `target` with `row[target] + row[source]`.
    pub fn add_row_into(&mut self, target: usize, source: usize) {
        debug_assert!(target < self.dim && source < self.dim);
        self.finalize_rows();
        if target == source || self.rows[source].is_empty() {
            return;
        }
        let src = core::mem::take(&mut self.rows[source]);
        let dst = core::mem::take(&mut self.rows[target]);
        let mut out = core::mem::take(&mut self.merge_buf);
        out.clear();
        out.reserve(dst.len() + src.len());

        let mut i = 0usize;
        let mut j = 0usize;
        while i < dst.len() && j < src.len() {
            let (dc, dv) = dst[i];
            let (sc, sv) = src[j];
            match dc.cmp(&sc) {
                Ordering::Less => {
                    out.push((dc, dv));
                    i += 1;
                }
                Ordering::Greater => {
                    out.push((sc, sv));
                    j += 1;
                }
                Ordering::Equal => {
                    let sum = dv + sv;
                    if sum != 0.0 {
                        out.push((dc, sum));
                    }
                    i += 1;
                    j += 1;
                }
            }
        }
        out.extend_from_slice(&dst[i..]);
        out.extend_from_slice(&src[j..]);

        self.rows[source] = src;
        self.rows[target] = out;
        self.merge_buf = dst;
    }

    /// Multiply every entry in `row` by `scale`.
    pub fn scale_row(&mut self, row: usize, scale: f64) {
        debug_assert!(row < self.dim);
        self.finalize_rows();
        if scale == 0.0 {
            self.rows[row].clear();
            return;
        }
        for entry in &mut self.rows[row] {
            entry.1 *= scale;
        }
        self.rows[row].retain(|&(_, val)| val != 0.0);
    }

    /// Add `delta` to entry `(row, col)` in the finalized row storage.
    pub fn add_row_entry(&mut self, row: usize, col: usize, delta: f64) {
        debug_assert!(row < self.dim && col < self.dim);
        if delta == 0.0 {
            return;
        }
        self.finalize_rows();
        let entries = &mut self.rows[row];
        match entries.binary_search_by_key(&col, |&(c, _)| c) {
            Ok(pos) => {
                entries[pos].1 += delta;
                if entries[pos].1 == 0.0 {
                    entries.remove(pos);
                }
            }
            Err(pos) => {
                entries.insert(pos, (col, delta));
            }
        }
    }

    fn row_diagonal(&self, row: usize) -> f64 {
        let entries = &self.rows[row];
        match entries.binary_search_by_key(&row, |&(c, _)| c) {
            Ok(pos) => entries[pos].1,
            Err(_) => 0.0,
        }
    }

    /// Factorize the assembled matrix into `P * A = L * U` with partial
    /// pivoting. `node_count` bounds the leading rows scanned for runaway
    /// conductance diagnostics (node unknowns precede branch unknowns).
    pub fn factorize(&mut self, node_count: usize) -> Result<(), SparseError> {
        self.finalize_rows();
        if self.dim == 0 {
            return Ok(());
        }

        // Largest diagonal conductance into a node row before elimination
        // permutes the matrix, matching dense LU's diagnostic.
        let mut runaway_node = 0usize;
        let mut runaway_siemens = 0.0_f64;
        for node in 0..node_count.min(self.dim) {
            let magnitude = self.row_diagonal(node).abs();
            if magnitude > runaway_siemens {
                runaway_siemens = magnitude;
                runaway_node = node;
            }
        }

        // Convert sorted rows to CSC columns (each column stays sorted by row).
        for col in &mut self.a_cols {
            col.clear();
        }
        for (row, entries) in self.rows.iter().enumerate() {
            for &(col, val) in entries {
                if val != 0.0 {
                    self.a_cols[col].push((row, val));
                }
            }
        }

        self.pinv.fill(usize::MAX);
        self.perm.fill(0);
        self.u_diag.fill(0.0);
        self.work.fill(0.0);

        for k in 0..self.dim {
            self.stamp = self.stamp.wrapping_add(1);
            if self.stamp == 0 {
                self.seen.fill(0);
                self.stamp = 1;
            }
            let mark = self.stamp;
            self.touched.clear();
            self.toporder.clear();
            self.dfs_stack.clear();

            // Scatter column k of A and seed iterative DFS from already-pivoted
            // rows touched by A[:, k].
            for &(orig_row, val) in &self.a_cols[k] {
                if self.seen[orig_row] != mark {
                    self.seen[orig_row] = mark;
                    self.touched.push(orig_row);
                    if self.pinv[orig_row] < k {
                        self.dfs_stack.push((orig_row, 0));
                    }
                }
                self.work[orig_row] = val;
            }

            // Iterative post-order DFS finds every column j < k of L that can
            // contribute fill into column k, without risking stack overflow on
            // deep ladders.
            while let Some(&(orig_row, child_idx)) = self.dfs_stack.last() {
                let j = self.pinv[orig_row];
                if child_idx < self.l_cols[j].len() {
                    let next_row = self.l_cols[j][child_idx].0;
                    let top = self.dfs_stack.len() - 1;
                    self.dfs_stack[top].1 = child_idx + 1;
                    if self.seen[next_row] != mark {
                        self.seen[next_row] = mark;
                        self.touched.push(next_row);
                        if self.pinv[next_row] < k {
                            self.dfs_stack.push((next_row, 0));
                        }
                    }
                } else {
                    self.toporder.push(j);
                    self.dfs_stack.pop();
                }
            }

            // Because l_cols[j] only references rows unpivoted at step j, every
            // edge satisfies j < pinv[next_row]. Sorting ascending yields a valid
            // topological order that matches canonical row elimination order.
            self.toporder.sort_unstable();

            // Left-looking sparse triangular solve for column k.
            for &j in &self.toporder {
                let xj = self.work[self.perm[j]];
                if xj != 0.0 {
                    for &(r, l_val) in &self.l_cols[j] {
                        self.work[r] -= xj * l_val;
                    }
                }
            }

            // Partial pivoting across unpivoted rows with deterministic
            // tie-breaking (smallest original row index wins ties).
            let mut pivot_row: Option<usize> = None;
            let mut pivot_magnitude = 0.0_f64;
            for &r in &self.touched {
                if self.pinv[r] == usize::MAX {
                    let magnitude = self.work[r].abs();
                    let better = magnitude > pivot_magnitude
                        || (magnitude == pivot_magnitude
                            && pivot_row.is_some_and(|best| r < best));
                    if better {
                        pivot_magnitude = magnitude;
                        pivot_row = Some(r);
                    }
                }
            }

            let pivot_orig_row = match pivot_row {
                Some(row) if pivot_magnitude >= PIVOT_MIN => row,
                _ => {
                    if runaway_siemens > RUNAWAY_SIEMENS
                        && pivot_magnitude * runaway_siemens > RUNAWAY_PIVOT_PRODUCT
                    {
                        return Err(SparseError::RunawayConductance {
                            node: runaway_node,
                            siemens: runaway_siemens,
                        });
                    }
                    return Err(SparseError::Singular { row: k });
                }
            };

            let pivot_val = self.work[pivot_orig_row];
            self.pinv[pivot_orig_row] = k;
            self.perm[k] = pivot_orig_row;
            self.u_diag[k] = pivot_val;

            self.u_cols[k].clear();
            self.l_cols[k].clear();
            for &r in &self.touched {
                let val = self.work[r];
                self.work[r] = 0.0;
                if r == pivot_orig_row || val == 0.0 {
                    continue;
                }
                let row_step = self.pinv[r];
                if row_step < k {
                    self.u_cols[k].push((row_step, val));
                } else {
                    let factor = val / pivot_val;
                    if factor != 0.0 {
                        self.l_cols[k].push((r, factor));
                    }
                }
            }
            self.u_cols[k].sort_unstable_by_key(|&(row, _)| row);
            self.l_cols[k].sort_unstable_by_key(|&(row, _)| row);
        }

        // Remap L's row indices from original coordinates to pivoted step
        // coordinates once so forward substitution needs no indirection.
        for col in &mut self.l_cols {
            for entry in col.iter_mut() {
                entry.0 = self.pinv[entry.0];
            }
            col.sort_unstable_by_key(|&(piv_row, _)| piv_row);
        }

        Ok(())
    }

    /// Solve `A * x = rhs` using the cached sparse LU factors, writing `x` into
    /// `solution`. Must only be called after a successful [`Self::factorize`].
    pub fn solve(&self, rhs: &[f64], solution: &mut [f64]) {
        debug_assert_eq!(rhs.len(), self.dim);
        debug_assert_eq!(solution.len(), self.dim);
        for (k, slot) in solution.iter_mut().enumerate() {
            *slot = rhs[self.perm[k]];
        }
        // Column-oriented forward substitution: L * y = P * rhs.
        for j in 0..self.dim {
            let yj = solution[j];
            if yj != 0.0 {
                for &(piv_row, l_val) in &self.l_cols[j] {
                    solution[piv_row] -= l_val * yj;
                }
            }
        }
        // Column-oriented back substitution: U * x = y.
        for k in (0..self.dim).rev() {
            let xk = solution[k] / self.u_diag[k];
            solution[k] = xk;
            if xk != 0.0 {
                for &(row, u_val) in &self.u_cols[k] {
                    solution[row] -= u_val * xk;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dense_lu_solve(dim: usize, a: &[f64], b: &[f64]) -> Vec<f64> {
        let mut m = a.to_vec();
        let mut rhs = b.to_vec();
        for col in 0..dim {
            let mut pivot_row = col;
            let mut pivot_mag = m[col * dim + col].abs();
            for row in (col + 1)..dim {
                let mag = m[row * dim + col].abs();
                if mag > pivot_mag {
                    pivot_mag = mag;
                    pivot_row = row;
                }
            }
            assert!(pivot_mag >= PIVOT_MIN);
            if pivot_row != col {
                for idx in 0..dim {
                    m.swap(pivot_row * dim + idx, col * dim + idx);
                }
                rhs.swap(pivot_row, col);
            }
            let pivot = m[col * dim + col];
            for row in (col + 1)..dim {
                let factor = m[row * dim + col] / pivot;
                if factor == 0.0 {
                    continue;
                }
                m[row * dim + col] = 0.0;
                for idx in (col + 1)..dim {
                    m[row * dim + idx] -= factor * m[col * dim + idx];
                }
                rhs[row] -= factor * rhs[col];
            }
        }
        let mut x = vec![0.0; dim];
        for row in (0..dim).rev() {
            let mut acc = rhs[row];
            for idx in (row + 1)..dim {
                acc -= m[row * dim + idx] * x[idx];
            }
            x[row] = acc / m[row * dim + row];
        }
        x
    }

    fn max_residual(dim: usize, triplets: &[(usize, usize, f64)], x: &[f64], b: &[f64]) -> f64 {
        let mut ax = vec![0.0; dim];
        for &(r, c, v) in triplets {
            ax[r] += v * x[c];
        }
        ax.iter()
            .zip(b)
            .map(|(lhs, rhs)| (lhs - rhs).abs())
            .fold(0.0_f64, f64::max)
    }

    #[test]
    fn duplicate_triplets_sum_deterministically_and_solve() {
        let mut lu = SparseLu::new(3);
        let triplets = [
            (0, 0, 2.0),
            (0, 0, 3.0),
            (0, 1, -1.0),
            (1, 0, -1.0),
            (1, 1, 4.0),
            (1, 2, -2.0),
            (2, 1, -2.0),
            (2, 2, 5.0),
            // Exact cancellation entry.
            (0, 2, 7.0),
            (0, 2, -7.0),
        ];
        for &(r, c, v) in &triplets {
            lu.push_triplet(r, c, v);
        }
        let b = [1.0, 2.0, 3.0];
        let mut x = vec![0.0; 3];
        lu.factorize(3).unwrap();
        lu.solve(&b, &mut x);
        assert!(max_residual(3, &triplets, &x, &b) < 1e-13);
    }

    #[test]
    fn zero_diagonal_requires_partial_pivoting() {
        let mut lu = SparseLu::new(4);
        // Saddle-point MNA pattern with zero diagonals on branch rows.
        let triplets = [
            (0, 2, 1.0),
            (2, 0, 1.0),
            (0, 1, -0.5),
            (1, 0, -0.5),
            (1, 1, 1.0),
            (1, 3, -1.0),
            (3, 1, -1.0),
        ];
        for &(r, c, v) in &triplets {
            lu.push_triplet(r, c, v);
        }
        let b = [0.25, -1.0, 5.0, -3.0];
        let mut x = vec![0.0; 4];
        lu.factorize(2).unwrap();
        lu.solve(&b, &mut x);
        assert!(max_residual(4, &triplets, &x, &b) < 1e-13);
    }

    #[test]
    fn dense_equivalence_on_deterministic_sparse_matrix() {
        let dim = 40;
        let mut seed = 0x1234_5678_9abc_def0_u64;
        let mut next_f64 = || {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let bits = (seed >> 11) as f64 / (1u64 << 53) as f64;
            bits * 2.0 - 1.0
        };

        let mut dense = vec![0.0; dim * dim];
        let mut lu = SparseLu::new(dim);
        let mut triplets = Vec::new();
        for r in 0..dim {
            // Keep a few diagonal entries strictly zero to force pivoting.
            if r % 7 != 0 {
                let d = 5.0 + next_f64();
                dense[r * dim + r] += d;
                lu.push_triplet(r, r, d);
                triplets.push((r, r, d));
            }
            for step in 1..=3 {
                let c = (r + step * 5) % dim;
                let v = next_f64();
                dense[r * dim + c] += v;
                lu.push_triplet(r, c, v);
                triplets.push((r, c, v));
            }
            if r % 7 == 0 {
                let c = (r + 1) % dim;
                let v = 3.0;
                dense[r * dim + c] += v;
                lu.push_triplet(r, c, v);
                triplets.push((r, c, v));
            }
        }
        let b: Vec<f64> = (0..dim).map(|_| next_f64() * 10.0).collect();
        let expected = dense_lu_solve(dim, &dense, &b);
        let mut actual = vec![0.0; dim];
        lu.factorize(dim).unwrap();
        lu.solve(&b, &mut actual);

        for (lhs, rhs) in actual.iter().zip(&expected) {
            assert!((lhs - rhs).abs() < 1e-12, "{lhs} vs {rhs}");
        }
        assert!(max_residual(dim, &triplets, &actual, &b) < 1e-12);
    }

    #[test]
    fn row_operations_match_dense_elimination() {
        // Mirror diode series-resistance row reduction on a 3x3 system.
        let mut dense = [
            1.0_f64, 0.0, 0.0, // anode
            0.0, 2.0, -1.0, // junction
            0.0, -1.0, 3.0, // cathode
        ];
        let mut rhs_d = [1.0_f64, 2.0, 3.0];

        let mut lu = SparseLu::new(3);
        for r in 0..3 {
            for c in 0..3 {
                lu.push_triplet(r, c, dense[r * 3 + c]);
            }
        }
        let mut rhs_s = rhs_d;

        // Add junction row (1) into anode row (0), scale junction by 0.5, add
        // reduced series conductance between junction (1) and anode (0).
        let scale = 0.5;
        let coeff = 2.0;
        for c in 0..3 {
            dense[c] += dense[3 + c];
            dense[3 + c] *= scale;
        }
        rhs_d[0] += rhs_d[1];
        rhs_d[1] *= scale;
        dense[3 + 1] += coeff;
        dense[3] -= coeff;

        lu.add_row_into(0, 1);
        rhs_s[0] += rhs_s[1];
        lu.scale_row(1, scale);
        rhs_s[1] *= scale;
        lu.add_row_entry(1, 1, coeff);
        lu.add_row_entry(1, 0, -coeff);

        let expected = dense_lu_solve(3, &dense, &rhs_d);
        let mut actual = vec![0.0; 3];
        lu.factorize(3).unwrap();
        lu.solve(&rhs_s, &mut actual);
        for (lhs, rhs) in actual.iter().zip(&expected) {
            assert!((lhs - rhs).abs() < 1e-13);
        }
    }

    #[test]
    fn reports_singular_and_runaway_conductance() {
        let mut singular = SparseLu::new(3);
        singular.push_triplet(0, 0, 1.0);
        singular.push_triplet(1, 1, 2.0);
        assert_eq!(singular.factorize(3), Err(SparseError::Singular { row: 2 }));

        let mut runaway = SparseLu::new(2);
        runaway.push_triplet(0, 0, 1e35);
        runaway.push_triplet(0, 1, 1.0);
        runaway.push_triplet(1, 0, 1.0);
        assert_eq!(
            runaway.factorize(1),
            Err(SparseError::RunawayConductance {
                node: 0,
                siemens: 1e35,
            })
        );

        // A genuinely floating node alongside a runaway conductance elsewhere
        // still reports Singular (pivot * g == 0).
        let mut floating = SparseLu::new(2);
        floating.push_triplet(1, 1, 1e35);
        assert_eq!(floating.factorize(2), Err(SparseError::Singular { row: 0 }));
    }

    #[test]
    fn large_tridiagonal_ladder_is_accurate_sparse_and_deterministic() {
        let dim = 1024;
        let solve_once = || {
            let mut lu = SparseLu::new(dim);
            let mut rhs = vec![0.0; dim];
            // Resistor ladder: V(0) = 1024, V(dim-1) = 1 -> linear profile
            // V(i) = dim - i when all interior nodes satisfy -V(i-1)+2V(i)-V(i+1)=0.
            for i in 0..dim {
                if i == 0 {
                    lu.push_triplet(i, i, 2.0);
                    lu.push_triplet(i, i + 1, -1.0);
                    rhs[i] = (dim + 1) as f64;
                } else if i + 1 == dim {
                    lu.push_triplet(i, i - 1, -1.0);
                    lu.push_triplet(i, i, 2.0);
                    rhs[i] = 0.0;
                } else {
                    lu.push_triplet(i, i - 1, -1.0);
                    lu.push_triplet(i, i, 2.0);
                    lu.push_triplet(i, i + 1, -1.0);
                }
            }
            lu.factorize(dim).unwrap();
            let mut x = vec![0.0; dim];
            lu.solve(&rhs, &mut x);
            (x, lu.nnz_factors())
        };

        let (first, nnz) = solve_once();
        let (second, _) = solve_once();
        assert!(nnz < 4 * dim, "expected O(n) fill, got {nnz} for dim={dim}");
        for (i, (&a, &b)) in first.iter().zip(&second).enumerate() {
            assert_eq!(a.to_bits(), b.to_bits(), "nondeterministic at {i}");
            let expected = (dim - i) as f64;
            assert!((a - expected).abs() < 1e-8, "node {i}: {a} vs {expected}");
        }
    }

    #[test]
    fn solve_reuses_factors_and_handles_stamp_wraparound() {
        let mut lu = SparseLu::new(4);
        lu.stamp = u32::MAX;
        for i in 0..4 {
            lu.push_triplet(i, i, 4.0);
            if i + 1 < 4 {
                lu.push_triplet(i, i + 1, -1.0);
                lu.push_triplet(i + 1, i, -1.0);
            }
        }
        lu.factorize(4).unwrap();
        let mut x = vec![0.0; 4];
        for scale in [1.0, -3.5, 10.0] {
            let b = [3.0 * scale, 2.0 * scale, 2.0 * scale, 3.0 * scale];
            lu.solve(&b, &mut x);
            for value in &x {
                assert!((value - scale).abs() < 1e-13);
            }
        }
    }
}
