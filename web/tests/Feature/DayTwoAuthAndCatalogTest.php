<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Product;
use App\Models\Unit;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\RateLimiter;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class DayTwoAuthAndCatalogTest extends TestCase
{
    use RefreshDatabase;

    public function test_guest_is_redirected_to_login_and_staff_login_redirects_to_pos(): void
    {
        $this->seed();

        $this->get('/')->assertRedirect('/login');
        $this->get('/products')->assertRedirect('/login');

        // Fresh login without intended URL redirects staff directly to /pos
        session()->forget('url.intended');

        $response = $this->post('/login', [
            'username' => 'kasir',
            'password' => 'password123',
        ]);

        $response->assertRedirect('/pos');
        $this->assertAuthenticated();
        $this->assertDatabaseHas('audit_logs', ['event_type' => 'auth.login']);
    }

    public function test_rbac_blocks_staff_from_finance_and_admin_routes_with_403(): void
    {
        $this->seed();

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $superAdmin = User::query()->where('username', 'superadmin')->firstOrFail();

        // Staff: blocked from /finance, /users, /settings; allowed on /pos & /products
        $this->actingAs($staff)->get('/finance')->assertForbidden();
        $this->actingAs($staff)->get('/users')->assertForbidden();
        $this->actingAs($staff)->get('/settings')->assertForbidden();
        $this->actingAs($staff)->get('/products')->assertOk();
        $this->actingAs($staff)->get('/pos')->assertOk();

        // Manager: allowed on /finance; blocked from /users & /settings
        $this->actingAs($manager)->get('/finance')->assertOk();
        $this->actingAs($manager)->get('/users')->assertForbidden();
        $this->actingAs($manager)->get('/settings')->assertForbidden();

        // Super Admin: allowed everywhere
        $this->actingAs($superAdmin)->get('/finance')->assertOk();
        $this->actingAs($superAdmin)->get('/users')->assertOk();
        $this->actingAs($superAdmin)->get('/settings')->assertOk();
    }

    public function test_staff_payload_never_receives_historical_avg_cost_or_last_buy_cost(): void
    {
        $this->seed();

        $staff = User::query()->where('username', 'kasir')->firstOrFail();
        $manager = User::query()->where('username', 'manajer')->firstOrFail();

        // Staff MUST NOT receive avg_cost or last_buy_cost keys in Inertia props
        $this->actingAs($staff)
            ->get('/products')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Products/Index')
                ->where('auth.user.canViewCost', false)
                ->has('products.0', fn (Assert $item) => $item
                    ->missing('avg_cost')
                    ->missing('last_buy_cost')
                    ->etc()
                )
            );

        // Manager MUST receive avg_cost and last_buy_cost keys
        $this->actingAs($manager)
            ->get('/products')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Products/Index')
                ->where('auth.user.canViewCost', true)
                ->has('products.0', fn (Assert $item) => $item
                    ->has('avg_cost')
                    ->has('last_buy_cost')
                    ->etc()
                )
            );
    }

    public function test_can_create_multi_unit_product_and_reject_duplicate_barcode_in_same_store(): void
    {
        $this->seed();

        $manager = User::query()->where('username', 'manajer')->firstOrFail();
        $pcs = Unit::query()->where('code', 'pcs')->firstOrFail();
        $dus = Unit::query()->where('code', 'dus')->firstOrFail();

        $this->actingAs($manager)
            ->post('/products', [
                'sku' => 'TEH-PUC-350',
                'name' => 'Teh Pucuk Harum 350ml',
                'base_unit_id' => $pcs->id,
                'min_stock_qty' => 12,
                'initial_buy_cost' => '2416.6667',
                'is_pinned_pos' => true,
                'units' => [
                    [
                        'unit_id' => $pcs->id,
                        'is_base' => true,
                        'conversion_factor' => '1',
                        'barcode' => '8996001600269',
                        'sell_price' => '3500',
                        'is_default_pos_unit' => true,
                    ],
                    [
                        'unit_id' => $dus->id,
                        'is_base' => false,
                        'conversion_factor' => '24',
                        'barcode' => '8996001600270',
                        'sell_price' => '76000',
                        'is_default_pos_unit' => false,
                    ],
                ],
            ])
            ->assertRedirect();

        $product = Product::query()->where('sku', 'TEH-PUC-350')->firstOrFail();
        $this->assertSame('2416.6667', (string) $product->last_buy_cost);
        $this->assertCount(2, $product->productUnits);

        // Duplicate barcode in same store must fail validation
        $this->actingAs($manager)
            ->post('/products', [
                'sku' => 'TEH-DUP-01',
                'name' => 'Produk Barcode Sama',
                'base_unit_id' => $pcs->id,
                'units' => [
                    [
                        'unit_id' => $pcs->id,
                        'is_base' => true,
                        'conversion_factor' => '1',
                        'barcode' => '8996001600269',
                        'sell_price' => '4000',
                        'is_default_pos_unit' => true,
                    ],
                ],
            ])
            ->assertSessionHasErrors('units.0.barcode');
    }

    public function test_manager_pin_verification_succeeds_and_rate_limits_after_five_failures(): void
    {
        $this->seed();
        RateLimiter::clear('manager-pin:1:3:127.0.0.1');

        $staff = User::query()->where('username', 'kasir')->firstOrFail();

        // Valid manager PIN (123456) succeeds & logs audit event
        $this->actingAs($staff)
            ->postJson('/api/auth/verify-pin', [
                'pin' => '123456',
                'required_permission' => 'pos.void_approve',
            ])
            ->assertOk()
            ->assertJson(['verified' => true]);

        $this->assertTrue(
            AuditLog::query()->where('event_type', 'pin.verified')->whereNotNull('approver_id')->exists()
        );

        // 5 consecutive invalid attempts trigger 422, 6th triggers 429 rate limit
        for ($i = 1; $i <= 5; $i++) {
            $this->actingAs($staff)
                ->postJson('/api/auth/verify-pin', [
                    'pin' => '999999',
                    'required_permission' => 'pos.void_approve',
                ])
                ->assertStatus(422);
        }

        $this->actingAs($staff)
            ->postJson('/api/auth/verify-pin', [
                'pin' => '123456',
                'required_permission' => 'pos.void_approve',
            ])
            ->assertStatus(429);

        $this->assertTrue(
            AuditLog::query()->where('event_type', 'pin.rate_limited')->exists()
        );
    }
}
