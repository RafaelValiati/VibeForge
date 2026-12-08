CREATE TABLE `routing_settings` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`fast_provider` text,
	`smart_provider` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`),
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `messages` ADD `tier` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `route_reason` text;--> statement-breakpoint
ALTER TABLE `provider_settings` DROP COLUMN `active`;