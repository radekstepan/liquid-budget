PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_id` text,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`group_label` text NOT NULL,
	`balance` integer DEFAULT 0 NOT NULL,
	`on_budget` integer DEFAULT true NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`last_reconciled_at` text,
	`last_reconciled_balance` integer,
	`archived` integer DEFAULT false NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`account_type_raw` text,
	CONSTRAINT "accounts_kind_check" CHECK("__new_accounts"."kind" IN ('liquid', 'credit', 'offbudget', 'split'))
);
--> statement-breakpoint
INSERT INTO `__new_accounts`("id", "entity_id", "name", "kind", "group_label", "balance", "on_budget", "sort", "last_reconciled_at", "last_reconciled_balance", "archived", "notes", "account_type_raw") SELECT "id", "entity_id", "name", "kind", "group_label", "balance", "on_budget", "sort", "last_reconciled_at", "last_reconciled_balance", "archived", "notes", "account_type_raw" FROM `accounts`;--> statement-breakpoint
DROP TABLE `accounts`;--> statement-breakpoint
ALTER TABLE `__new_accounts` RENAME TO `accounts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;