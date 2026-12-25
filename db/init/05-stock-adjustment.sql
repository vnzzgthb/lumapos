-- Apply after 04 and commit before the application writes this movement type.
ALTER TYPE public.stock_movement_type ADD VALUE IF NOT EXISTS 'adjustment_in';
