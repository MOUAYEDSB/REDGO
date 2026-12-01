import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CartBadge } from '../../../components/CartBadge';
import { MarketCategoryNeonIcon } from '../../../components/MarketCategoryNeonIcon';
import { Screen } from '../../../components/Screen';
import { useCart } from '../../../context/CartContext';
import { ThemePalette, useTheme } from '../../../context/ThemeContext';
import { formatMillimes } from '../../../services/cart';
import {
  CatalogBusiness,
  CatalogProduct,
  fetchBusinessById,
  fetchRestaurantProducts,
} from '../../../services/catalog';
import { openContactPicker } from '../../../services/contact';

export default function MarketStoreScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { palette } = useTheme();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { items, addProduct, updateQuantity, removeItem, totalItemsCount, subtotalMillimes } = useCart();

  const [store, setStore] = useState<CatalogBusiness | null>(null);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('Tous');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadStore = useCallback(async () => {
    if (!id) return;
    const [biz, prods] = await Promise.all([
      fetchBusinessById(String(id)),
      fetchRestaurantProducts(String(id)),
    ]);
    setStore(biz);
    setProducts(prods);
    setIsLoading(false);
    setRefreshing(false);
  }, [id]);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  const categories = useMemo(() => {
    const cats = Array.from(new Set(products.map((p) => p.category || 'Autres')));
    return ['Tous', ...cats];
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const catMatch = selectedCategory === 'Tous' || (p.category || 'Autres') === selectedCategory;
      const q = searchQuery.trim().toLowerCase();
      const textMatch =
        !q || p.name.toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q);
      return catMatch && textMatch;
    });
  }, [products, selectedCategory, searchQuery]);

  const cartQuantities = useMemo(() => {
    const map = new Map<string, { quantity: number; key: string }>();
    items.forEach((item) => {
      if (item.selectedOptions.length === 0 && !item.notes && !item.variantId) {
        map.set(item.productId, { quantity: item.quantity, key: item.key });
      }
    });
    return map;
  }, [items]);

  const handleQuickAdd = (product: CatalogProduct) => {
    if (product.hasVariants) {
      router.push(`/market/product/${product.id}`);
      return;
    }
    const existing = cartQuantities.get(product.id);
    if (existing) {
      updateQuantity(existing.key, existing.quantity + 1);
    } else {
      addProduct({
        productId: product.id,
        productType: 'courses',
        businessId: store?.id || product.businessId,
        businessName: store?.name || product.businessName || 'Courses REDGO',
        productName: product.name,
        productImage: product.imageUrl || 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=500',
        unitPriceMillimes: product.priceMillimes,
        quantity: 1,
      });
    }
  };

  const handleMinus = (product: CatalogProduct) => {
    const existing = cartQuantities.get(product.id);
    if (!existing) return;
    if (existing.quantity > 1) {
      updateQuantity(existing.key, existing.quantity - 1);
    } else {
      removeItem(existing.key);
    }
  };

  return (
    <Screen
      scroll
      style={styles.screen}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadStore();
          }}
          tintColor={palette.primary}
          colors={[palette.primary]}
        />
      }
    >
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => router.back()}
          style={[styles.backBtn, { backgroundColor: palette.card, borderColor: palette.border }]}
        >
          <Ionicons name="arrow-back" size={20} color={palette.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
            {store?.name || 'Épicerie REDGO'}
          </Text>
          <Text style={[styles.subtitle, { color: palette.textSecondary }]} numberOfLines={1}>
            {store?.address || "M'Saken & Messaadine"}
          </Text>
        </View>
        <CartBadge />
      </View>

      {/* Cover Banner */}
      <View style={[styles.coverCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Image
          source={{
            uri:
              store?.coverImageUrl ||
              'https://images.unsplash.com/photo-1542838132-92c53300491e?w=900',
          }}
          style={styles.coverImg}
          contentFit="cover"
        />
        <View style={styles.coverBody}>
          <Text style={[styles.coverDesc, { color: palette.textSecondary }]}>
            {store?.description || 'Produits frais et épicerie du quotidien livrés en scooter.'}
          </Text>
          <View style={styles.metaRow}>
            <View style={styles.metaBadge}>
              <Ionicons name="time-outline" size={13} color={palette.success} />
              <Text style={[styles.metaText, { color: palette.text }]}>15–25 min</Text>
            </View>
            <View style={styles.metaBadge}>
              <Ionicons name="bicycle-outline" size={13} color={palette.primary} />
              <Text style={[styles.metaText, { color: palette.text }]}>2.500 DT</Text>
            </View>
            {store?.phone ? (
              <Pressable
                onPress={() => openContactPicker(store.phone!, store.name)}
                style={styles.contactChip}
              >
                <Ionicons name="call-outline" size={13} color={palette.primary} />
                <Text style={[styles.metaText, { color: palette.primary }]}>Contacter</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      {/* Search */}
      <View style={[styles.searchBox, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Ionicons name="search" size={18} color={palette.textSecondary} />
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Rechercher dans cette épicerie..."
          placeholderTextColor={palette.textSecondary}
          style={[styles.searchInput, { color: palette.text }]}
        />
      </View>

      {/* Neon Category Filters */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catsRow}>
        {categories.map((cat) => {
          const isActive = selectedCategory === cat;
          return (
            <Pressable
              key={cat}
              onPress={() => setSelectedCategory(cat)}
              style={{ alignItems: 'center', width: 70, gap: 5 }}
            >
              <MarketCategoryNeonIcon category={cat} size={50} active={isActive} />
              <Text
                style={{
                  color: isActive ? palette.primary : palette.textSecondary,
                  fontSize: 10,
                  fontWeight: isActive ? '800' : '600',
                  textAlign: 'center',
                }}
                numberOfLines={2}
              >
                {cat}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Products */}
      {isLoading ? (
        <ActivityIndicator color={palette.primary} style={{ marginVertical: 40 }} />
      ) : filteredProducts.length === 0 ? (
        <View style={[styles.emptyBox, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <Ionicons name="basket-outline" size={38} color={palette.textSecondary} />
          <Text style={[styles.emptyTitle, { color: palette.text }]}>Aucun produit disponible</Text>
        </View>
      ) : (
        <View style={styles.grid}>
          {filteredProducts.map((product) => {
            const cartItem = cartQuantities.get(product.id);
            const qty = cartItem ? cartItem.quantity : 0;
            return (
              <Pressable
                key={product.id}
                onPress={() => router.push(`/market/product/${product.id}`)}
                style={[styles.prodCard, { backgroundColor: palette.card, borderColor: palette.border }]}
              >
                <Image
                  source={{
                    uri:
                      product.imageUrl ||
                      'https://images.unsplash.com/photo-1542838132-92c53300491e?w=500',
                  }}
                  style={styles.prodImg}
                  contentFit="cover"
                />
                <View style={styles.prodBody}>
                  <Text style={[styles.prodName, { color: palette.text }]} numberOfLines={2}>
                    {product.name}
                  </Text>
                  <View style={styles.prodFooter}>
                    <Text style={[styles.prodPrice, { color: palette.primary }]}>
                      {formatMillimes(product.priceMillimes)}
                    </Text>
                    {qty > 0 ? (
                      <View style={styles.qtyPill}>
                        <Pressable onPress={() => handleMinus(product)} hitSlop={6}>
                          <Ionicons name="remove" size={14} color="#fff" />
                        </Pressable>
                        <Text style={styles.qtyText}>{qty}</Text>
                        <Pressable onPress={() => handleQuickAdd(product)} hitSlop={6}>
                          <Ionicons name="add" size={14} color="#fff" />
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        onPress={() => handleQuickAdd(product)}
                        style={[styles.addBtn, { backgroundColor: palette.primary }]}
                      >
                        <Ionicons name="add" size={16} color="#fff" />
                      </Pressable>
                    )}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {totalItemsCount > 0 ? (
        <Pressable
          onPress={() => router.push('/cart')}
          style={[styles.cartBar, { backgroundColor: palette.primary }]}
        >
          <Text style={styles.cartBarText}>
            Voir mon panier ({totalItemsCount}) · {formatMillimes(subtotalMillimes)}
          </Text>
          <Ionicons name="arrow-forward" size={18} color="#fff" />
        </Pressable>
      ) : null}
    </Screen>
  );
}

const createStyles = (palette: ThemePalette) =>
  StyleSheet.create({
  screen: { paddingHorizontal: 18, paddingBottom: 40 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 19, fontWeight: '900' },
  subtitle: { fontSize: 11, marginTop: 2 },
  coverCard: { borderRadius: 18, borderWidth: 1, overflow: 'hidden', marginBottom: 12 },
  coverImg: { width: '100%', height: 130 },
  coverBody: { padding: 12, gap: 8 },
  coverDesc: { fontSize: 12, lineHeight: 17 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 14 },
  metaBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  contactChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: palette.primary,
  },
  metaText: { fontSize: 12, fontWeight: '700' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 14,
  },
  searchInput: { flex: 1, fontSize: 13 },
  catsRow: { gap: 10, paddingBottom: 14 },
  emptyBox: { borderRadius: 16, borderWidth: 1, padding: 30, alignItems: 'center', gap: 8 },
  emptyTitle: { fontSize: 15, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingBottom: 30 },
  prodCard: {
    width: '48%',
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  prodImg: { width: '100%', height: 110 },
  prodBody: { padding: 10, gap: 8 },
  prodName: { fontSize: 13, fontWeight: '700', minHeight: 34 },
  prodFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  prodPrice: { fontSize: 13, fontWeight: '900' },
  addBtn: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  qtyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FF202A',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  qtyText: { color: '#fff', fontSize: 12, fontWeight: '900' },
  cartBar: {
    marginTop: 10,
    marginBottom: 24,
    height: 50,
    borderRadius: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cartBarText: { color: '#fff', fontSize: 14, fontWeight: '900' },
  });
