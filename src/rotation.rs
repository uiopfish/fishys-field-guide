//! Expected multi-skill casting rotations.
//!
//! A rotation chooses a long-run cast rate for each selected skill to maximize
//! expected damage per second subject to:
//!
//! - each skill's own repeat limit (cast time, cooldown, and the 1-second
//!   cast-request interval),
//! - one shared cast channel: each cast occupies max(cast time, 1 second), and
//! - an Energy budget per second of combat.
//!
//! Basic attacks continue while casting, so the rotation's DPS adds to basic
//! attack DPS rather than replacing it.
//!
//! This is a linear program with two shared constraints, so an optimum exists
//! at a vertex where at most two rates lie strictly between zero and their
//! limits. The solver enumerates those vertices exactly; the number of skills
//! is capped to keep that enumeration small.

/// Upper bound on selected skills so vertex enumeration stays cheap enough for
/// leaderboards that solve one rotation per route.
pub const MAX_ROTATION_SKILLS: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RotationCandidate {
    pub expected_damage_per_cast: f64,
    pub max_casts_per_second: f64,
    /// Seconds of the shared cast channel each cast occupies.
    pub channel_seconds: f64,
    pub energy_cost: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RotationSolution {
    pub casts_per_second: Vec<f64>,
    pub expected_dps: f64,
    pub channel_utilization: f64,
    pub energy_per_second: f64,
}

const EPSILON: f64 = 1e-9;

pub fn solve_rotation(
    candidates: &[RotationCandidate],
    energy_budget_per_second: f64,
) -> RotationSolution {
    let candidates = &candidates[..candidates.len().min(MAX_ROTATION_SKILLS)];
    let budget = if energy_budget_per_second.is_finite() {
        energy_budget_per_second.max(0.0)
    } else {
        f64::MAX
    };
    let limits: Vec<f64> = candidates
        .iter()
        .map(|candidate| sanitize(candidate.max_casts_per_second))
        .collect();

    // Fast path: casting everything at its limit fits both constraints.
    if within_constraints(candidates, &limits, budget) {
        return solution(candidates, limits);
    }

    let count = candidates.len();
    let mut best = solution(candidates, vec![0.0; count]);
    let mut status = vec![Status::Zero; count];
    enumerate(candidates, &limits, budget, &mut status, 0, 0, &mut best);
    best
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    Zero,
    Limit,
    Free,
}

fn enumerate(
    candidates: &[RotationCandidate],
    limits: &[f64],
    budget: f64,
    status: &mut [Status],
    index: usize,
    free_count: usize,
    best: &mut RotationSolution,
) {
    if index == status.len() {
        if let Some(rates) = vertex(candidates, limits, budget, status)
            && within_constraints(candidates, &rates, budget)
        {
            let candidate = solution(candidates, rates);
            if candidate.expected_dps > best.expected_dps + EPSILON {
                *best = candidate;
            }
        }
        return;
    }
    for next in [Status::Zero, Status::Limit, Status::Free] {
        if next == Status::Free && free_count == 2 {
            continue;
        }
        status[index] = next;
        let free_count = free_count + usize::from(next == Status::Free);
        enumerate(
            candidates,
            limits,
            budget,
            status,
            index + 1,
            free_count,
            best,
        );
    }
}

/// Resolves the free rates of one status assignment. Returns `None` when the
/// assignment has no valid vertex.
fn vertex(
    candidates: &[RotationCandidate],
    limits: &[f64],
    budget: f64,
    status: &[Status],
) -> Option<Vec<f64>> {
    let mut rates: Vec<f64> = status
        .iter()
        .zip(limits)
        .map(|(status, limit)| {
            if *status == Status::Limit {
                *limit
            } else {
                0.0
            }
        })
        .collect();
    let free: Vec<usize> = (0..status.len())
        .filter(|index| status[*index] == Status::Free)
        .collect();
    let channel_left = 1.0 - channel_use(candidates, &rates);
    let energy_left = budget - energy_use(candidates, &rates);

    match free.as_slice() {
        [] => Some(rates),
        [only] => {
            // One free rate takes the largest value the remaining room allows.
            let candidate = candidates[*only];
            let mut rate = limits[*only];
            if candidate.channel_seconds > 0.0 {
                rate = rate.min(channel_left / candidate.channel_seconds);
            }
            if candidate.energy_cost > 0.0 {
                rate = rate.min(energy_left / candidate.energy_cost);
            }
            if rate < -EPSILON {
                return None;
            }
            rates[*only] = rate.max(0.0);
            Some(rates)
        }
        [first, second] => {
            // Both shared constraints bind.
            let (a, b) = (candidates[*first], candidates[*second]);
            let determinant = a.channel_seconds * b.energy_cost - b.channel_seconds * a.energy_cost;
            if determinant.abs() < EPSILON {
                return None;
            }
            let rate_a =
                (channel_left * b.energy_cost - b.channel_seconds * energy_left) / determinant;
            let rate_b =
                (a.channel_seconds * energy_left - channel_left * a.energy_cost) / determinant;
            let in_range = |rate: f64, limit: f64| rate >= -EPSILON && rate <= limit + EPSILON;
            if !in_range(rate_a, limits[*first]) || !in_range(rate_b, limits[*second]) {
                return None;
            }
            rates[*first] = rate_a.clamp(0.0, limits[*first]);
            rates[*second] = rate_b.clamp(0.0, limits[*second]);
            Some(rates)
        }
        _ => None,
    }
}

fn within_constraints(candidates: &[RotationCandidate], rates: &[f64], budget: f64) -> bool {
    channel_use(candidates, rates) <= 1.0 + 1e-7
        && energy_use(candidates, rates) <= budget + 1e-7 * budget.max(1.0)
}

fn channel_use(candidates: &[RotationCandidate], rates: &[f64]) -> f64 {
    candidates
        .iter()
        .zip(rates)
        .map(|(candidate, rate)| candidate.channel_seconds * rate)
        .sum()
}

fn energy_use(candidates: &[RotationCandidate], rates: &[f64]) -> f64 {
    candidates
        .iter()
        .zip(rates)
        .map(|(candidate, rate)| candidate.energy_cost * rate)
        .sum()
}

fn solution(candidates: &[RotationCandidate], casts_per_second: Vec<f64>) -> RotationSolution {
    let expected_dps = candidates
        .iter()
        .zip(&casts_per_second)
        .map(|(candidate, rate)| sanitize(candidate.expected_damage_per_cast) * rate)
        .sum();
    RotationSolution {
        channel_utilization: channel_use(candidates, &casts_per_second),
        energy_per_second: energy_use(candidates, &casts_per_second),
        casts_per_second,
        expected_dps,
    }
}

fn sanitize(value: f64) -> f64 {
    if value.is_finite() {
        value.max(0.0)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(damage: f64, repeat: f64, channel: f64, energy: f64) -> RotationCandidate {
        RotationCandidate {
            expected_damage_per_cast: damage,
            max_casts_per_second: 1.0 / repeat,
            channel_seconds: channel,
            energy_cost: energy,
        }
    }

    fn close(left: f64, right: f64) -> bool {
        (left - right).abs() < 1e-6
    }

    #[test]
    fn unlimited_energy_casts_every_skill_at_its_repeat_limit() {
        let skills = [skill(100.0, 10.0, 1.0, 20.0), skill(50.0, 5.0, 1.0, 10.0)];
        let result = solve_rotation(&skills, f64::INFINITY);
        assert!(close(result.expected_dps, 10.0 + 10.0));
        assert!(close(result.channel_utilization, 0.3));
    }

    #[test]
    fn energy_budget_prefers_damage_per_energy() {
        // A: 10 damage/energy, B: 2 damage/energy. 3 Energy/s affords A at its
        // 0.2/s limit (2 Energy/s) and B with the remaining 1 Energy/s.
        let skills = [skill(100.0, 5.0, 1.0, 10.0), skill(20.0, 1.0, 1.0, 10.0)];
        let result = solve_rotation(&skills, 3.0);
        assert!(close(result.casts_per_second[0], 0.2));
        assert!(close(result.casts_per_second[1], 0.1));
        assert!(close(result.expected_dps, 20.0 + 2.0));
        assert!(close(result.energy_per_second, 3.0));
    }

    #[test]
    fn shared_cast_channel_limits_spammable_skills() {
        // Two no-cooldown 1-second skills cannot both be cast every second.
        let skills = [skill(30.0, 1.0, 1.0, 0.0), skill(20.0, 1.0, 1.0, 0.0)];
        let result = solve_rotation(&skills, 0.0);
        assert!(close(result.casts_per_second[0], 1.0));
        assert!(close(result.casts_per_second[1], 0.0));
        assert!(close(result.expected_dps, 30.0));
    }

    #[test]
    fn both_constraints_binding_finds_the_mixed_vertex() {
        // A is energy-hungry but channel-cheap per damage; B the reverse.
        let skills = [skill(100.0, 1.0, 1.0, 100.0), skill(40.0, 1.0, 1.0, 0.0)];
        // Budget 50 Energy/s: A at 0.5/s uses all Energy and half the channel;
        // B fills the other half.
        let result = solve_rotation(&skills, 50.0);
        assert!(close(result.casts_per_second[0], 0.5));
        assert!(close(result.casts_per_second[1], 0.5));
        assert!(close(result.expected_dps, 70.0));
    }

    #[test]
    fn zero_budget_only_allows_free_skills() {
        let skills = [skill(100.0, 2.0, 1.0, 10.0)];
        let result = solve_rotation(&skills, 0.0);
        assert!(close(result.expected_dps, 0.0));
    }
}
