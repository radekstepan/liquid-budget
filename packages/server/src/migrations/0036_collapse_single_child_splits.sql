-- Collapse split transactions that have only one sub-transaction into a
-- regular transaction (or regular transfer) on the parent row.
--
-- A one-leg split is invalid in the app (`assertSplitsBalanced` requires
-- at least two children), so opening one in the Edit modal shows
-- "Split must have at least two sub-transactions". YNAB4 backups can
-- contain a split with a single transfer leg; the importer now collapses
-- those, and this migration repairs existing rows.
--
-- Balance math is unchanged: the parent is excluded from balances while
-- its single child carries the amount. Copying the child's fields onto
-- the parent and deleting the child preserves every account balance and
-- keeps reconciliation links/status on the surviving row.
UPDATE `transactions` AS `p`
SET
  `category_id` = (
    SELECT `c`.`category_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `payee` = (
    SELECT `c`.`payee` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `payee_id` = (
    SELECT `c`.`payee_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `memo` = COALESCE(
    NULLIF((
      SELECT `c`.`memo` FROM `transactions` AS `c`
      WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
    ), ''),
    `p`.`memo`
  ),
  `amount` = (
    SELECT `c`.`amount` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `status` = (
    SELECT `c`.`status` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `check_number` = COALESCE((
    SELECT `c`.`check_number` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ), `p`.`check_number`),
  `fitid` = COALESCE((
    SELECT `c`.`fitid` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ), `p`.`fitid`),
  `ynab_id` = COALESCE((
    SELECT `c`.`ynab_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ), `p`.`ynab_id`),
  `imported_payee` = COALESCE((
    SELECT `c`.`imported_payee` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ), `p`.`imported_payee`),
  `source` = COALESCE((
    SELECT `c`.`source` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ), `p`.`source`),
  `flag_color` = COALESCE((
    SELECT `c`.`flag_color` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ), `p`.`flag_color`),
  `needs_review` = (
    SELECT `c`.`needs_review` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_entity_id` = (
    SELECT `c`.`transfer_entity_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_account_id` = (
    SELECT `c`.`transfer_account_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_status` = CASE
    WHEN (
      SELECT `c`.`transfer_account_id` FROM `transactions` AS `c`
      WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
    ) IS NOT NULL THEN (
      SELECT `c`.`transfer_status` FROM `transactions` AS `c`
      WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
    )
    ELSE `p`.`transfer_status`
  END,
  `transfer_memo` = (
    SELECT `c`.`transfer_memo` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_check_number` = (
    SELECT `c`.`transfer_check_number` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_fitid` = (
    SELECT `c`.`transfer_fitid` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_ynab_id` = (
    SELECT `c`.`transfer_ynab_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_imported_payee` = (
    SELECT `c`.`transfer_imported_payee` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_source` = (
    SELECT `c`.`transfer_source` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `is_income` = (
    SELECT `c`.`is_income` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `income_month` = (
    SELECT `c`.`income_month` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `income_category_raw` = (
    SELECT `c`.`income_category_raw` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `reconciled_at` = (
    SELECT `c`.`reconciled_at` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `reconciliation_id` = (
    SELECT `c`.`reconciliation_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_reconciled_at` = (
    SELECT `c`.`transfer_reconciled_at` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  ),
  `transfer_reconciliation_id` = (
    SELECT `c`.`transfer_reconciliation_id` FROM `transactions` AS `c`
    WHERE `c`.`parent_id` = `p`.`id` LIMIT 1
  )
WHERE `p`.`id` IN (
  SELECT `parent_id` FROM `transactions`
  WHERE `parent_id` IS NOT NULL
  GROUP BY `parent_id`
  HAVING COUNT(*) = 1
);
--> statement-breakpoint
DELETE FROM `transactions`
WHERE `parent_id` IS NOT NULL
  AND `parent_id` IN (
    SELECT `parent_id` FROM `transactions`
    WHERE `parent_id` IS NOT NULL
    GROUP BY `parent_id`
    HAVING COUNT(*) = 1
  );
