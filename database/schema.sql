CREATE DATABASE IF NOT EXISTS sm_billing CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE sm_billing;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(80) NOT NULL UNIQUE DEFAULT 'owner',
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS settings (
  id TINYINT UNSIGNED PRIMARY KEY DEFAULT 1,
  shop_name VARCHAR(160) NOT NULL,
  tagline VARCHAR(255) NOT NULL,
  owner_name VARCHAR(160) NOT NULL,
  phones VARCHAR(120) NOT NULL,
  email VARCHAR(180) NOT NULL,
  address TEXT NOT NULL,
  state VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  pan_no VARCHAR(20) NOT NULL DEFAULT '',
  shop_gstin VARCHAR(20) NOT NULL DEFAULT '',
  bank_name VARCHAR(160) NOT NULL DEFAULT '',
  bank_account_no VARCHAR(80) NOT NULL DEFAULT '',
  bank_ifsc VARCHAR(30) NOT NULL DEFAULT '',
  bank_branch VARCHAR(160) NOT NULL DEFAULT '',
  bill_title VARCHAR(100) NOT NULL DEFAULT 'BILL / ESTIMATE',
  bill_prefix VARCHAR(20) NOT NULL DEFAULT 'SM-',
  next_bill_number BIGINT UNSIGNED NOT NULL DEFAULT 1,
  default_gst DECIMAL(5,2) NOT NULL DEFAULT 0,
  services JSON NOT NULL,
  terms JSON NOT NULL,
  logo_path VARCHAR(255) NULL,
  password_lock BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS customers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(180) NOT NULL,
  address TEXT NOT NULL,
  phone VARCHAR(30) NOT NULL DEFAULT '',
  gstin VARCHAR(20) NOT NULL DEFAULT '',
  state VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_customers_name (name), INDEX idx_customers_phone (phone)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(200) NOT NULL UNIQUE,
  unit VARCHAR(20) NOT NULL DEFAULT 'Nos',
  default_rate DECIMAL(15,2) NOT NULL DEFAULT 0,
  hsn_sac VARCHAR(20) NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_items_active_name (active, name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bills (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_no VARCHAR(50) NOT NULL UNIQUE,
  bill_date DATE NOT NULL,
  customer_id BIGINT UNSIGNED NULL,
  customer_name VARCHAR(180) NOT NULL,
  customer_address TEXT NOT NULL,
  customer_phone VARCHAR(30) NOT NULL DEFAULT '',
  customer_gstin VARCHAR(20) NOT NULL DEFAULT '',
  customer_state VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  subtotal DECIMAL(15,2) NOT NULL,
  gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
  gst_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  cgst_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  sgst_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  igst_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  grand_total DECIMAL(15,2) NOT NULL,
  amount_words VARCHAR(500) NOT NULL,
  status ENUM('Paid','Partial','Pending','Cancelled') NOT NULL DEFAULT 'Pending',
  payment_mode ENUM('Cash','UPI','Bank','Cheque') NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  cancelled_at TIMESTAMP NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  request_id CHAR(36) UNIQUE,
  CONSTRAINT fk_bills_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  INDEX idx_bills_date (bill_date), INDEX idx_bills_status (status),
  INDEX idx_bills_customer_lookup (customer_id,status),
  INDEX idx_bills_customer_name (customer_name), INDEX idx_bills_phone (customer_phone)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bill_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_id BIGINT UNSIGNED NOT NULL,
  line_no INT UNSIGNED NOT NULL,
  item_id BIGINT UNSIGNED NULL,
  description VARCHAR(500) NOT NULL,
  hsn_sac VARCHAR(20) NOT NULL DEFAULT '',
  qty DECIMAL(15,3) NOT NULL,
  unit VARCHAR(20) NOT NULL,
  rate DECIMAL(15,2) NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  CONSTRAINT fk_bill_items_bill FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE,
  CONSTRAINT fk_bill_items_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE SET NULL,
  UNIQUE KEY uq_bill_line (bill_id, line_no)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_id BIGINT UNSIGNED NOT NULL,
  payment_date DATE NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  mode ENUM('Cash','UPI','Bank','Cheque') NOT NULL,
  reference_no VARCHAR(100) NOT NULL DEFAULT '',
  notes VARCHAR(500) NOT NULL DEFAULT '',
  request_id CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_bill FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE RESTRICT,
  UNIQUE KEY uq_payment_request (bill_id,request_id),
  INDEX idx_payments_bill_date (bill_id, payment_date), INDEX idx_payments_date (payment_date)
) ENGINE=InnoDB;

INSERT INTO settings (id,shop_name,tagline,owner_name,phones,email,address,state,shop_gstin,bill_title,bill_prefix,next_bill_number,default_gst,services,terms)
VALUES (1,'SM ENTERPRISES','Aluminium Solutions for a Better Tomorrow','Shyam Maurya','9960180251 / 9049362370','smenterprises0100@gmail.com','Shop No. 02, Bhoomi (Vinay Complex) CHSL., Rajiv Nagar, Bolinj, Virar West - 401303, Palghar, Maharashtra.','Maharashtra','','BILL / ESTIMATE','SM-',1,0,
JSON_ARRAY('Aluminium Profiles','Doors & Windows','Railings','False Ceiling','Aluminium Fabrication','Other Aluminium Works'),
JSON_ARRAY('Goods once sold will not be taken back.','All disputes are subject to Vasai jurisdiction.','Interest @ 18% p.a. will be charged on delayed payments.'))
ON DUPLICATE KEY UPDATE id=id;

INSERT IGNORE INTO items (name,unit,default_rate) VALUES
('Aluminium Profiles','Kg',0),('Doors & Windows','Sq.ft',0),('Railings','Rft',0),
('False Ceiling','Sq.ft',0),('Aluminium Fabrication','Job',0),('Other Aluminium Works','Job',0);
