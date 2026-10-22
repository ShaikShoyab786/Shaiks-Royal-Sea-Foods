CREATE UNIQUE INDEX assignment_offers_one_active_per_order_idx
  ON order_assignment_offers (order_id)
  WHERE status IN ('offered', 'accepted');
