package com.example.demo.repositories;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import com.example.demo.models.ComboActivo;

@Repository
public interface ComboActivoRepository extends JpaRepository<ComboActivo, Integer> {

    List<ComboActivo> findByActivoTrueOrderByIdComboAsc();

    Optional<ComboActivo> findFirstByProductoPrincipalIdAndProductoAsociadoIdAndActivoTrue(
            Integer productoPrincipalId, Integer productoAsociadoId);
}
