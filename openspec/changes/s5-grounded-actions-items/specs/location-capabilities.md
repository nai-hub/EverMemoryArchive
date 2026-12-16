# Spec: Location Capabilities & Bounded World Evolution (S5-D)

1. Place names, descriptions, and map connections MUST NOT grant procurement, storage, or crafting capabilities. Only explicitly registered `world_capabilities` entries enable location services.
2. Source queries MUST distinguish `unknown_source`, `unavailable_closed`, `unreachable`, `unauthorized`, `uninspected_stock`, and `observed_sold_out` without leaking private spaces or generating stock.
3. `WorldEvolutionProposal` separates proposal, approval, and place commit under capacity, cycle, topology, kill-switch, and budget limits, and never auto-creates items or fulfills prior wishes.
