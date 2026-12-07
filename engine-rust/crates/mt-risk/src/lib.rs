//! Pre-Trade Risk Firewall & Kill Switch for Indian MT Rust Live Execution Daemon.

use mt_core::Paise;

#[derive(Debug, Clone)]
pub struct RiskEnvelope {
    pub max_lots_per_order: u32,
    pub lot_size: u32,
    pub max_daily_loss_paise: Paise,
    pub stale_tick_cutoff_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RiskVerdict {
    Allow,
    Reject(&'static str),
}

pub struct PreTradeFirewall {
    pub envelope: RiskEnvelope,
    pub kill_switch_armed: bool,
    pub daily_mtm_paise: Paise,
}

impl PreTradeFirewall {
    pub fn new(envelope: RiskEnvelope) -> Self {
        Self {
            envelope,
            kill_switch_armed: false,
            daily_mtm_paise: 0,
        }
    }

    pub fn trigger_kill_switch(&mut self) {
        self.kill_switch_armed = true;
    }

    pub fn validate(&self, qty: u32, tick_age_ms: u64) -> RiskVerdict {
        if self.kill_switch_armed {
            return RiskVerdict::Reject("kill_switch_armed");
        }
        let max_qty = self.envelope.max_lots_per_order.saturating_mul(self.envelope.lot_size.max(1));
        if qty > max_qty {
            return RiskVerdict::Reject("max_lots_per_order_breached");
        }
        if self.daily_mtm_paise <= -self.envelope.max_daily_loss_paise.abs() {
            return RiskVerdict::Reject("max_daily_loss_breached");
        }
        if tick_age_ms > self.envelope.stale_tick_cutoff_ms {
            return RiskVerdict::Reject("stale_market_feed");
        }
        RiskVerdict::Allow
    }
}
